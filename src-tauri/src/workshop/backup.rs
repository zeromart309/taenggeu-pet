use super::{
    checked_directory, copy_installed_packs, is_regular_entry, is_safe_zip_rel, read_manifest,
    read_relative_asset, sanitize_pack_id, TemporaryDirectory, MAX_ENTRY_BYTES,
};
use crate::{
    config::{config_dir, normalize_loaded_settings, save_settings, AppSettings},
    ensure_settings_window, skin_directory_path,
    usage::Usage,
    AppState,
};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{Cursor, Read, Write},
    path::{Path, PathBuf},
};
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use zip::{write::SimpleFileOptions, ZipArchive, ZipWriter};

const MAX_BACKUP: u64 = 64 * 1024 * 1024;
const MAX_ENTRIES: usize = 4096;
const PRESETS: &str = "workshop-presets.json";
const DRAFT: &str = "workshop-draft.json";
const USAGE: &str = "usage.json";
const SETTINGS: &str = "settings.json";

#[derive(Serialize, Deserialize)]
struct Metadata {
    version: u32,
    settings: AppSettings,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    packs: usize,
    has_presets: bool,
    has_draft: bool,
    has_usage: bool,
    collection: Vec<String>,
    conflicts: Vec<String>,
}

struct Import {
    bytes: Vec<u8>,
}

#[derive(Default)]
pub struct BackupSelection(std::sync::Mutex<Option<Import>>);

fn portable(mut settings: AppSettings) -> AppSettings {
    settings.x = None;
    settings.y = None;
    settings.display_id = None;
    settings.skin_directory = None;
    settings.click_through = false;
    settings.cursor_enabled = false;
    settings.audio_beat = false;
    settings
}

fn add(
    zip: &mut ZipWriter<Cursor<Vec<u8>>>,
    name: &str,
    bytes: &[u8],
    budget: &mut (usize, u64),
) -> Result<(), String> {
    budget.0 += 1;
    budget.1 += bytes.len() as u64;
    if budget.0 > MAX_ENTRIES || budget.1 > MAX_BACKUP || bytes.len() as u64 > MAX_ENTRY_BYTES {
        return Err("Backup exceeds its size or record limit".into());
    }
    zip.start_file(
        name,
        SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated),
    )
    .map_err(|e| e.to_string())?;
    zip.write_all(bytes).map_err(|e| e.to_string())
}

fn pack_files(pack: &Path) -> Result<Vec<PathBuf>, String> {
    let mut files = Vec::new();
    let mut folders = vec![PathBuf::new()];
    let mut entries = 0;
    while let Some(folder) = folders.pop() {
        for entry in fs::read_dir(pack.join(&folder)).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let rel = folder.join(entry.file_name());
            let meta = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
            entries += 1;
            if entries > MAX_ENTRIES || !is_safe_zip_rel(&rel) || !is_regular_entry(&meta) {
                return Err("Invalid workshop pack entry in backup".into());
            }
            if meta.is_dir() {
                folders.push(rel);
            } else {
                files.push(rel);
            }
        }
    }
    files.sort();
    Ok(files)
}

fn bounded_read(path: &Path, limit: u64) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > limit {
        return Err("Backup file is too large".into());
    }
    Ok(bytes)
}

#[derive(Clone, Copy, PartialEq)]
enum Scope {
    Preferences,
    User,
    BeforeRestore,
}

// Caller holds the settings and workshop locks in that order.
fn export(
    app: &AppHandle,
    settings: &AppSettings,
    scope: Scope,
    include_usage: bool,
) -> Result<Vec<u8>, String> {
    let mut zip = ZipWriter::new(Cursor::new(Vec::new()));
    let mut budget = (0, 0);
    let metadata = Metadata {
        version: 1,
        settings: portable(settings.clone()),
    };
    add(
        &mut zip,
        SETTINGS,
        &serde_json::to_vec(&metadata).map_err(|e| e.to_string())?,
        &mut budget,
    )?;
    if scope == Scope::Preferences {
        return Ok(zip.finish().map_err(|e| e.to_string())?.into_inner());
    }
    for name in [PRESETS, DRAFT] {
        let path = config_dir(app).join(name);
        if path.try_exists().map_err(|e| e.to_string())? {
            let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
            if !is_regular_entry(&meta) || !meta.is_file() {
                return Err("Unsafe workshop file".into());
            }
            add(&mut zip, name, &workshop_bytes(name, &path)?, &mut budget)?;
        }
    }
    if include_usage {
        add(
            &mut zip,
            USAGE,
            &app.state::<Usage>().backup_bytes()?,
            &mut budget,
        )?;
    }
    // Restores only add new packs, never overwrite installed ones.
    let root = skin_directory_path(app, settings);
    if scope == Scope::User && root.try_exists().map_err(|e| e.to_string())? {
        for entry in fs::read_dir(checked_directory(&root)?).map_err(|e| e.to_string())? {
            let pack = entry.map_err(|e| e.to_string())?.path();
            let Some(manifest) = read_manifest(&pack) else {
                continue;
            };
            let name = sanitize_pack_id(&manifest.pack_id).ok_or("Invalid pack ID")?;
            for relative in pack_files(&pack)? {
                if !portable_asset(&relative) {
                    continue;
                }
                let zip_name = format!(
                    "packs/{name}/{}",
                    relative.to_string_lossy().replace('\\', "/")
                );
                add(
                    &mut zip,
                    &zip_name,
                    &read_relative_asset(&pack, &relative)?,
                    &mut budget,
                )?;
            }
        }
    }
    let bytes = zip.finish().map_err(|e| e.to_string())?.into_inner();
    if bytes.len() as u64 > MAX_BACKUP {
        return Err("Backup file is too large".into());
    }
    Ok(bytes)
}

// Project only the fields persisted by workshopAppearance / CustomPreset.
// Older drafts may have been saved with extra machine-local preferences.
fn workshop_bytes(name: &str, path: &Path) -> Result<Vec<u8>, String> {
    use serde_json::Value;
    let mut value: Value =
        serde_json::from_slice(&bounded_read(path, 2 * 1024 * 1024)?).map_err(|e| e.to_string())?;
    let sanitize = |item: &mut Value| -> Result<(), String> {
        if !item["slots"].is_object()
            || (name == PRESETS && (!item["name"].is_string() || !item["presetId"].is_string()))
        {
            return Err("Invalid workshop appearance".into());
        }
        serde_json::from_value::<AppSettings>(item.clone()).map_err(|e| e.to_string())?;
        let fields = item.as_object_mut().ok_or("Expected workshop object")?;
        fields.retain(|key, _| {
            matches!(
                key.as_str(),
                "presetId"
                    | "name"
                    | "activePreset"
                    | "scale"
                    | "opacity"
                    | "fpsCap"
                    | "bodyVariant"
                    | "posture"
                    | "keyboardScale"
                    | "mouseScale"
                    | "slots"
                    | "tints"
                    | "keyboardLayout"
                    | "cameraPreset"
            )
        });
        if let Some(slots) = fields.get_mut("slots").and_then(Value::as_object_mut) {
            slots.retain(|key, _| {
                matches!(
                    key.as_str(),
                    "bodyFinish" | "shell" | "face" | "headwear" | "eyewear" | "keyboard"
                )
            });
        }
        Ok(())
    };
    if name == PRESETS {
        for item in value.as_array_mut().ok_or("Expected workshop presets")? {
            sanitize(item)?;
        }
    } else if !value.is_null() {
        sanitize(&mut value)?;
    }
    serde_json::to_vec(&value).map_err(|e| e.to_string())
}

fn portable_asset(path: &Path) -> bool {
    if path
        .components()
        .any(|c| c.as_os_str().to_string_lossy().starts_with('.'))
    {
        return false;
    }
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "json" => {
            path == Path::new("manifest.json")
                || path.starts_with("parts")
                || path.starts_with("presets")
        }
        "png" | "webp" | "jpg" | "jpeg" | "glb" | "wav" | "ogg" | "mp3" => true,
        _ => false,
    }
}

fn unpack(bytes: &[u8], dir: &Path) -> Result<Metadata, String> {
    let mut zip = ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
    if zip.len() > MAX_ENTRIES {
        return Err("Backup has too many entries".into());
    }
    let mut remaining = MAX_BACKUP;
    for index in 0..zip.len() {
        let file = zip.by_index(index).map_err(|e| e.to_string())?;
        let rel = file.enclosed_name().ok_or("Unsafe backup path")?;
        let is_pack = rel.starts_with("packs") && rel.components().count() >= 3;
        if file.is_dir()
            || !is_safe_zip_rel(&rel)
            || (!is_pack
                && ![SETTINGS, PRESETS, DRAFT, USAGE]
                    .iter()
                    .any(|name| rel == Path::new(name)))
        {
            return Err("Invalid backup entry".into());
        }
        let limit = remaining.min(MAX_ENTRY_BYTES);
        if file.size() > limit {
            return Err("Backup exceeds its unpacked size limit".into());
        }
        let mut content = Vec::new();
        file.take(limit + 1)
            .read_to_end(&mut content)
            .map_err(|e| e.to_string())?;
        if content.len() as u64 > limit {
            return Err("Backup exceeds its unpacked size limit".into());
        }
        remaining -= content.len() as u64;
        let target = dir.join(rel);
        fs::create_dir_all(target.parent().ok_or("Missing backup parent")?)
            .map_err(|e| e.to_string())?;
        fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(target)
            .and_then(|mut file| file.write_all(&content))
            .map_err(|e| e.to_string())?;
    }
    let value: serde_json::Value =
        serde_json::from_slice(&bounded_read(&dir.join(SETTINGS), MAX_ENTRY_BYTES)?)
            .map_err(|e| e.to_string())?;
    if !value["settings"]["scale"].is_number() || !value["settings"]["activePreset"].is_string() {
        return Err("Incomplete settings backup".into());
    }
    let metadata: Metadata = serde_json::from_value(value).map_err(|e| e.to_string())?;
    if metadata.version != 1 {
        return Err("Unsupported backup format".into());
    }
    for name in [PRESETS, DRAFT] {
        let path = dir.join(name);
        if path.exists() {
            let bytes = workshop_bytes(name, &path)?;
            fs::write(path, bytes).map_err(|e| e.to_string())?;
        }
    }
    if dir.join(USAGE).exists() {
        let bytes = bounded_read(&dir.join(USAGE), MAX_ENTRY_BYTES)?;
        let usage: serde_json::Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
        if !usage["days"].is_object() || !usage["enabled"].is_boolean() {
            return Err("Incomplete usage backup".into());
        }
        Usage::validate_backup(&bytes)?;
    }
    Ok(metadata)
}

fn inspect_packs(
    dir: &Path,
    root: &Path,
    skip_identical: bool,
) -> Result<(usize, Vec<String>), String> {
    let mut count = 0;
    let mut conflicts = Vec::new();
    if !dir.exists() {
        return Ok((count, conflicts));
    }
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
        let pack = entry.map_err(|e| e.to_string())?.path();
        let manifest = read_manifest(&pack).ok_or("Missing or invalid pack manifest")?;
        let name = sanitize_pack_id(&manifest.pack_id).ok_or("Invalid pack ID")?;
        if pack.file_name().and_then(|v| v.to_str()) != Some(name.as_str())
            || manifest.schema_version != "1.0.0"
        {
            return Err("Backup pack folder does not match its manifest".into());
        }
        count += 1;
        let existing = root.join(&name);
        if fs::symlink_metadata(&existing).is_ok() {
            let same = (|| -> Result<bool, String> {
                checked_directory(&existing)?;
                let incoming = pack_files(&pack)?;
                if incoming != pack_files(&existing)? {
                    return Ok(false);
                }
                for rel in incoming {
                    if read_relative_asset(&pack, &rel)? != read_relative_asset(&existing, &rel)? {
                        return Ok(false);
                    }
                }
                Ok(true)
            })()
            .unwrap_or(false);
            if same {
                if skip_identical {
                    fs::remove_dir_all(pack).map_err(|e| e.to_string())?;
                }
            } else {
                conflicts.push(name);
            }
        }
    }
    Ok((count, conflicts))
}

async fn choose_file(window: &WebviewWindow, save: bool) -> Result<Option<PathBuf>, String> {
    ensure_settings_window(window)?;
    let (send, receive) = std::sync::mpsc::sync_channel(1);
    let dialog = window
        .app_handle()
        .dialog()
        .file()
        .set_parent(window)
        .add_filter("Taenggeu backup", &["taengbackup"]);
    let selected = move |file| {
        let _ = send.send(file);
    };
    if save {
        dialog
            .set_file_name("taenggeu.taengbackup")
            .save_file(selected);
    } else {
        dialog.pick_file(selected);
    }
    tauri::async_runtime::spawn_blocking(move || receive.recv())
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?
        .map(|file| file.into_path().map_err(|e| e.to_string()))
        .transpose()
}

#[tauri::command]
pub async fn export_user_backup(
    window: WebviewWindow,
    app: AppHandle,
    include_usage: bool,
    preferences_only: Option<bool>,
) -> Result<bool, String> {
    let Some(path) = choose_file(&window, true).await? else {
        return Ok(false);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let settings = state.settings.lock().map_err(|e| e.to_string())?;
        let data = app.state::<super::user_data::WorkshopData>();
        let _data_guard = data.0.lock().map_err(|e| e.to_string())?;
        let scope = if preferences_only.unwrap_or(false) {
            Scope::Preferences
        } else {
            Scope::User
        };
        let bytes = export(&app, &settings, scope, include_usage)?;
        // A sibling staging file preserves an existing backup if writing fails.
        crate::config::write_atomic(&path, &bytes)?;
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn preview_user_backup(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<Option<Preview>, String> {
    let Some(path) = choose_file(&window, false).await? else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        let bytes = bounded_read(&path, MAX_BACKUP)?;
        let config = config_dir(&app);
        fs::create_dir_all(&config).map_err(|e| e.to_string())?;
        let temp = TemporaryDirectory::create(&config)?;
        unpack(&bytes, temp.path())?;
        let root = skin_directory_path(&app, &crate::get_settings(app.state()));
        let (packs, conflicts) = inspect_packs(&temp.path().join("packs"), &root, false)?;
        let preview = Preview {
            packs,
            conflicts,
            has_presets: temp.path().join(PRESETS).exists(),
            has_draft: temp.path().join(DRAFT).exists(),
            collection: if temp.path().join(USAGE).exists() {
                let data: serde_json::Value = serde_json::from_slice(&bounded_read(
                    &temp.path().join(USAGE),
                    MAX_ENTRY_BYTES,
                )?)
                .map_err(|e| e.to_string())?;
                data["collection"]
                    .as_object()
                    .map(|m| m.keys().cloned().collect())
                    .unwrap_or_default()
            } else {
                Vec::new()
            },
            has_usage: temp.path().join(USAGE).exists(),
        };
        *app.state::<BackupSelection>()
            .0
            .lock()
            .map_err(|e| e.to_string())? = Some(Import { bytes });
        Ok(Some(preview))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn dismiss_user_backup(
    window: WebviewWindow,
    selection: tauri::State<'_, BackupSelection>,
) -> Result<(), String> {
    ensure_settings_window(&window)?;
    *selection.0.lock().map_err(|e| e.to_string())? = None;
    Ok(())
}

#[tauri::command]
pub async fn restore_user_backup(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    ensure_settings_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        if app.get_webview_window("workshop").is_some() {
            return Err("Close the workshop before restoring a backup".into());
        }
        let state = app.state::<AppState>();
        let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
        let data = app.state::<super::user_data::WorkshopData>();
        let _data_guard = data.0.lock().map_err(|e| e.to_string())?;
        let selection = app.state::<BackupSelection>();
        let mut selected = selection.0.lock().map_err(|e| e.to_string())?;
        let incoming = selected.as_ref().ok_or("Preview a backup first")?;
        let config = config_dir(&app);
        let temp = TemporaryDirectory::create(&config)?;
        let metadata = unpack(&incoming.bytes, temp.path())?;
        let mut replacement = portable(metadata.settings);
        // Consent to system audio capture stays local to this installation.
        replacement.audio_beat = settings.audio_beat;
        replacement.global_input_enabled = settings.global_input_enabled;
        replacement.privacy_password_guard = settings.privacy_password_guard;
        replacement.onboarding_completed = settings.onboarding_completed;
        replacement.onboarding_shown = settings.onboarding_shown;
        replacement.x = settings.x;
        replacement.y = settings.y;
        replacement.display_id = settings.display_id.clone();
        replacement.skin_directory = settings.skin_directory.clone();
        replacement.cursor_restore_on_quit = settings.cursor_restore_on_quit;
        let replacement = normalize_loaded_settings(replacement);
        let root = skin_directory_path(&app, &settings);
        let packs = temp.path().join("packs");
        if !inspect_packs(&packs, &root, true)?.1.is_empty() {
            return Err("A pack in the backup conflicts with an installed skin".into());
        }
        // Keep one portable, re-importable snapshot. Fail closed before changing any files.
        let snapshot_scope = if [PRESETS, DRAFT, USAGE]
            .iter()
            .any(|name| temp.path().join(name).exists())
        {
            Scope::BeforeRestore
        } else {
            Scope::Preferences
        };
        let snapshot = export(
            &app,
            &settings,
            snapshot_scope,
            temp.path().join(USAGE).exists(),
        )?;
        let check = TemporaryDirectory::create(&config)?;
        unpack(&snapshot, check.path())?;
        crate::config::write_atomic(&config.join("before-restore.taengbackup"), &snapshot)?;
        let mut previous = Vec::new();
        let commit = || {
            let result = (|| {
                for name in [PRESETS, DRAFT] {
                    let source = temp.path().join(name);
                    if source.exists() {
                        let target = config.join(name);
                        let old = match fs::read(&target) {
                            Ok(bytes) => Some(bytes),
                            Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
                            Err(error) => return Err(error.to_string()),
                        };
                        crate::config::write_atomic(
                            &target,
                            &bounded_read(&source, MAX_ENTRY_BYTES)?,
                        )?;
                        previous.push((target, old));
                    }
                }
                save_settings(&app, &replacement)
            })();
            if let Err(mut error) = result {
                for (path, old) in previous.into_iter().rev() {
                    let restored = match old {
                        Some(bytes) => crate::config::write_atomic(&path, &bytes),
                        None => fs::remove_file(&path).map_err(|e| e.to_string()),
                    };
                    if let Err(rollback) = restored {
                        error.push_str(&format!("; rollback failed: {rollback}"));
                    }
                }
                return Err(error);
            }
            Ok(())
        };
        let usage = app.state::<Usage>();
        let apply = || {
            if temp.path().join(USAGE).exists() {
                usage.restore_backup(
                    &bounded_read(&temp.path().join(USAGE), MAX_ENTRY_BYTES)?,
                    commit,
                )
            } else {
                commit()
            }
        };
        if packs.exists() {
            if settings.skin_directory.is_none() {
                fs::create_dir_all(&root).map_err(|e| e.to_string())?;
            }
            copy_installed_packs(&packs, &root, apply)?;
        } else {
            apply()?;
        }
        *settings = replacement;
        *selected = None;
        drop(settings);
        app.request_restart();
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_restores_portable_settings_and_optional_data() {
        let temp = TemporaryDirectory::create(&std::env::temp_dir()).unwrap();
        let settings = AppSettings {
            x: Some(120),
            skin_directory: Some(PathBuf::from("/same-machine-only")),
            click_through: true,
            cursor_enabled: true,
            audio_beat: true,
            mouse_gap: 1.25,
            ..AppSettings::default()
        };
        let metadata = Metadata {
            version: 1,
            settings: portable(settings),
        };
        let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
        let mut budget = (0, 0);
        add(
            &mut archive,
            SETTINGS,
            &serde_json::to_vec(&metadata).unwrap(),
            &mut budget,
        )
        .unwrap();
        add(&mut archive, PRESETS, b"[]", &mut budget).unwrap();
        add(&mut archive, DRAFT, b"null", &mut budget).unwrap();
        add(
            &mut archive,
            USAGE,
            br#"{"enabled":false,"days":{}}"#,
            &mut budget,
        )
        .unwrap();
        let restored = unpack(&archive.finish().unwrap().into_inner(), temp.path()).unwrap();
        assert_eq!(restored.settings.mouse_gap, 1.25);
        assert!(restored.settings.x.is_none());
        assert!(restored.settings.skin_directory.is_none());
        assert!(!restored.settings.click_through);
        assert!(!restored.settings.audio_beat);
        assert!(!restored.settings.cursor_enabled);
        assert!(temp.path().join(USAGE).is_file());
    }

    #[test]
    fn workshop_export_strips_machine_data_and_rejects_invalid_presets() {
        let temp = TemporaryDirectory::create(&std::env::temp_dir()).unwrap();
        let file = temp.path().join(DRAFT);
        fs::write(&file, br#"{"skinDirectory":"secret","slots":{"face":"ok","token":"secret"},"password":"secret"}"#).unwrap();
        let bytes = workshop_bytes(DRAFT, &file).unwrap();
        assert_eq!(
            String::from_utf8(bytes).unwrap(),
            r#"{"slots":{"face":"ok"}}"#
        );
        fs::write(&file, b"[{}]").unwrap();
        assert!(workshop_bytes(PRESETS, &file).is_err());
    }

    #[test]
    fn excludes_unrelated_pack_files() {
        for name in ["manifest.json", "parts/a/model.glb", "presets/blue.json"] {
            assert!(portable_asset(Path::new(name)));
        }
        for name in [
            "token.json",
            ".git/config",
            ".private/key.png",
            "cursor.log",
            "secret.pem",
            "update.exe",
        ] {
            assert!(!portable_asset(Path::new(name)));
        }
    }

    #[test]
    fn backup_rejects_path_traversal() {
        let temp = TemporaryDirectory::create(&std::env::temp_dir()).unwrap();
        let mut archive = ZipWriter::new(Cursor::new(Vec::new()));
        let mut budget = (0, 0);
        add(&mut archive, "packs/../not-a-pack", b"unsafe", &mut budget).unwrap();
        assert!(unpack(&archive.finish().unwrap().into_inner(), temp.path()).is_err());
        assert!(!temp.path().join("not-a-pack").exists());
    }
}
