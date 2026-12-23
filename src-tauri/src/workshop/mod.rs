pub mod backup;
pub mod user_data;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};
use zip::write::SimpleFileOptions;
use zip::{ZipArchive, ZipWriter};

mod directory;
use directory::{checked_directory, is_regular_entry, TemporaryDirectory};
pub use directory::{copy_installed_packs, validate_directory_switch, validate_skin_directory};

const MAX_ARCHIVE_BYTES: usize = 15 * 1024 * 1024;
const MAX_ENTRY_BYTES: u64 = 10 * 1024 * 1024;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopPartRef {
    pub part_id: String,
    pub slot: String,
    pub entry: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopPackManifest {
    pub schema_version: String,
    pub pack_id: String,
    pub name: String,
    #[serde(default)]
    pub author: String,
    pub version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub parts: Vec<WorkshopPartRef>,
    #[serde(default)]
    pub presets: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledWorkshopPack {
    pub manifest: WorkshopPackManifest,
    pub root_dir: String,
    pub skins: Vec<serde_json::Value>,
}

pub fn default_packs_root(app: &AppHandle) -> PathBuf {
    crate::config::config_dir(app).join("workshop_packs")
}

fn packs_root(app: &AppHandle, configured: Option<&Path>) -> PathBuf {
    configured
        .map(Path::to_path_buf)
        .unwrap_or_else(|| default_packs_root(app))
}

// Holding settings across each filesystem operation serializes it with a directory switch.
fn with_packs_root<T>(
    app: &AppHandle,
    operation: impl FnOnce(&Path, bool) -> Result<T, String>,
) -> Result<T, String> {
    let state = app.state::<crate::AppState>();
    let settings = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?;
    let configured = settings.skin_directory.as_deref();
    operation(&packs_root(app, configured), configured.is_some())
}

fn sanitize_pack_id(raw: &str) -> Option<String> {
    let clean: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-'))
        .collect();
    if clean.len() < 3 || clean.starts_with('.') || !is_portable_component(&clean) {
        None
    } else {
        Some(clean)
    }
}

fn is_portable_component(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    !name.contains([':', '\\'])
        && !name.ends_with(['.', ' '])
        && !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        && !["COM", "LPT"].iter().any(|prefix| {
            stem.strip_prefix(prefix).is_some_and(|number| {
                matches!(
                    number,
                    "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
                )
            })
        })
}

fn is_safe_zip_rel(path: &Path) -> bool {
    !path.as_os_str().is_empty()
        && path.components().all(|component| {
            matches!(component, Component::Normal(name) if name.to_str().is_some_and(is_portable_component))
        })
}

fn read_manifest(dir: &Path) -> Option<WorkshopPackManifest> {
    let raw = read_relative_asset(dir, Path::new("manifest.json")).ok()?;
    serde_json::from_slice(&raw).ok()
}

fn read_relative_asset(dir: &Path, relative: &Path) -> Result<Vec<u8>, String> {
    if !is_safe_zip_rel(relative) {
        return Err("Invalid workshop asset path".into());
    }
    let root = checked_directory(dir)?;
    let mut path = root.clone();
    let mut components = relative.components().peekable();
    while let Some(component) = components.next() {
        path.push(component);
        let metadata = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
        if !is_regular_entry(&metadata) {
            return Err("Workshop asset path contains a link or special file".into());
        }
        if components.peek().is_none() && (!metadata.is_file() || metadata.len() > MAX_ENTRY_BYTES)
        {
            return Err("Invalid workshop asset file".into());
        }
    }
    let resolved = fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if !resolved.starts_with(&root) {
        return Err("Workshop asset resolves outside its pack".into());
    }
    let file = fs::File::open(resolved).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(MAX_ENTRY_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_ENTRY_BYTES {
        return Err("Workshop asset exceeds size limit".into());
    }
    Ok(bytes)
}

pub fn list_installed_packs(app: &AppHandle) -> Vec<InstalledWorkshopPack> {
    with_packs_root(app, |root, _| {
        let root = checked_directory(root)?;
        let entries = fs::read_dir(root).map_err(|e| e.to_string())?;
        Ok(entries
            .flatten()
            .filter_map(|entry| {
                let dir = entry.path();
                let manifest = read_manifest(&dir)?;
                let skins = manifest
                    .presets
                    .iter()
                    .take(128)
                    .filter_map(|file| {
                        let raw = read_relative_asset(&dir, Path::new(file)).ok()?;
                        if raw.len() > 65536 {
                            return None;
                        }
                        let preset: serde_json::Value = serde_json::from_slice(&raw).ok()?;
                        Some(serde_json::json!({
                            "presetId": preset.get("presetId")?.as_str()?,
                            "name": preset.get("name").and_then(|v| v.as_str()),
                            "slots": preset.get("slots")?.as_object()?,
                        }))
                    })
                    .collect();
                Some(InstalledWorkshopPack {
                    skins,
                    manifest,
                    root_dir: dir.to_string_lossy().into_owned(),
                })
            })
            .collect())
    })
    .unwrap_or_default()
}

pub fn import_taengpack_bytes(
    app: &AppHandle,
    zip_bytes: &[u8],
) -> Result<InstalledWorkshopPack, String> {
    if zip_bytes.len() > MAX_ARCHIVE_BYTES {
        return Err("Archive exceeds 15 MB workshop pack limit".to_string());
    }
    let reader = Cursor::new(zip_bytes);
    let mut archive =
        ZipArchive::new(reader).map_err(|e| format!("Invalid .taengpack zip: {e}"))?;

    let mut manifest_raw: Option<String> = None;
    let mut total_unpacked: u64 = 0;

    for i in 0..archive.len() {
        let mut file = archive
            .by_index(i)
            .map_err(|e| format!("Zip entry read: {e}"))?;
        let Some(rel) = file.enclosed_name().map(|p| p.to_path_buf()) else {
            return Err(format!("Blocked unsafe path in archive: {}", file.name()));
        };
        if !is_safe_zip_rel(&rel) {
            return Err(format!("Blocked unsafe relative path: {}", rel.display()));
        }
        if file.size() > MAX_ENTRY_BYTES {
            return Err(format!("Entry too large: {}", rel.display()));
        }
        total_unpacked = total_unpacked.saturating_add(file.size());
        if total_unpacked > (MAX_ARCHIVE_BYTES as u64) * 2 {
            return Err("Uncompressed pack size exceeds safe budget".to_string());
        }
        if rel == Path::new("manifest.json") {
            let mut buf = String::new();
            file.read_to_string(&mut buf)
                .map_err(|e| format!("Invalid manifest.json UTF-8: {e}"))?;
            manifest_raw = Some(buf);
        }
    }

    let manifest_str =
        manifest_raw.ok_or_else(|| "Missing manifest.json at archive root".to_string())?;
    let manifest: WorkshopPackManifest =
        serde_json::from_str(&manifest_str).map_err(|e| format!("Invalid manifest.json: {e}"))?;
    if manifest.schema_version != "1.0.0" {
        return Err(format!(
            "Unsupported schemaVersion: {}",
            manifest.schema_version
        ));
    }
    let folder_id = sanitize_pack_id(&manifest.pack_id)
        .ok_or_else(|| "Invalid packId in manifest.json".to_string())?;

    with_packs_root(app, |root, custom| {
        if !custom {
            fs::create_dir_all(root).map_err(|e| format!("Create workshop directory: {e}"))?;
        }
        let root = checked_directory(root)?;
        let staging = TemporaryDirectory::create(&root)?;
        let target_dir = root.join(&folder_id);
        let unpacked = staging.path().join("pack");
        fs::create_dir(&unpacked).map_err(|e| format!("Create staged pack directory: {e}"))?;

        let mut archive = ZipArchive::new(Cursor::new(zip_bytes)).map_err(|e| e.to_string())?;
        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
            let Some(rel) = file.enclosed_name().map(|p| p.to_path_buf()) else {
                continue;
            };
            let dest = unpacked.join(&rel);
            if file.is_dir() {
                fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
            } else {
                if let Some(parent) = dest.parent() {
                    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
                }
                let mut out = fs::File::create(&dest).map_err(|e| e.to_string())?;
                std::io::copy(&mut file, &mut out).map_err(|e| e.to_string())?;
            }
        }

        let previous = match fs::symlink_metadata(&target_dir) {
            Ok(_) => {
                let old = read_manifest(&target_dir).ok_or("Pack path is occupied")?;
                if sanitize_pack_id(&old.pack_id).as_deref() != Some(&folder_id) {
                    return Err("Pack path is occupied".into());
                }
                let backup = staging.path().join("previous");
                fs::rename(&target_dir, &backup)
                    .map_err(|e| format!("Back up existing pack: {e}"))?;
                Some(backup)
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => None,
            Err(e) => return Err(format!("Inspect pack path: {e}")),
        };
        if let Err(error) = fs::rename(&unpacked, &target_dir) {
            if let Some(backup) = previous {
                if let Err(restore) = fs::rename(&backup, &target_dir) {
                    return Err(format!(
                        "Install pack: {error}; restore previous pack from {}: {restore}",
                        staging.keep().join("previous").display()
                    ));
                }
            }
            return Err(format!("Install pack: {error}"));
        }
        Ok(InstalledWorkshopPack {
            skins: Vec::new(),
            manifest,
            root_dir: target_dir.to_string_lossy().into_owned(),
        })
    })
}

pub fn export_preset_taengpack(
    preset_json: &str,
    pack_id: &str,
    name: &str,
) -> Result<Vec<u8>, String> {
    let clean_id = sanitize_pack_id(pack_id).ok_or_else(|| "Invalid packId".to_string())?;
    let manifest = WorkshopPackManifest {
        schema_version: "1.0.0".to_string(),
        pack_id: clean_id,
        name: name.to_string(),
        author: "Taenggeu Workshop User".to_string(),
        version: "1.0.0".to_string(),
        description: "Exported from TaenggeuPet Workshop".to_string(),
        parts: Vec::new(),
        presets: vec!["presets/outfit.json".to_string()],
    };
    let manifest_str = serde_json::to_string_pretty(&manifest).map_err(|e| e.to_string())?;

    let mut cursor = Cursor::new(Vec::new());
    {
        let mut zip = ZipWriter::new(&mut cursor);
        let opts =
            SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);
        zip.start_file("manifest.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(manifest_str.as_bytes())
            .map_err(|e| e.to_string())?;
        zip.start_file("presets/outfit.json", opts)
            .map_err(|e| e.to_string())?;
        zip.write_all(preset_json.as_bytes())
            .map_err(|e| e.to_string())?;
        zip.finish().map_err(|e| e.to_string())?;
    }
    Ok(cursor.into_inner())
}
