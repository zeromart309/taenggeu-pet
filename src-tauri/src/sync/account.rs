use super::*;
use serde_json::{json, Value};
use std::path::Path;
use tauri::Manager;

pub(super) fn owner_key(state: &SyncStateFile, p: &PassportSession) -> String {
    digest_hex(&format!("{}:{}", state.api_base, p.user_id))
}

const EXTRA: &[&str] = &[
    "scale",
    "petScale",
    "keyboardScale",
    "mouseScale",
    "mouseGap",
    "opacity",
    "keyboardVolume",
    "interactionVolume",
    "soundEnabled",
    "taeyeonStars",
    "showMouseClickHints",
    "showMouseWheelHints",
    "showKeyBubbles",
    "keyboardHorizontal",
    "powerSaveFullscreen",
    "hideOnFullscreen",
    "fpsCap",
    "cursorSize",
    "cursorKeepTextBeam",
    "alwaysOnTop",
    "positionLocked",
];
const LOOK: &[&str] = &["activePreset", "slots", "tints"];
fn fields(s: &AppSettings, pins: &[String]) -> BTreeMap<String, Value> {
    let all = json!(s);
    let mut result: BTreeMap<String, Value> =
        serde_json::from_value(json!(CloudSettingsSnapshot::from_settings(s))).unwrap();
    for &k in EXTRA {
        result.insert(k.into(), all[k].clone());
    }
    result.insert("pins".into(), json!(pins));
    result
}
fn apply(
    s: &mut AppSettings,
    pins: &mut Vec<String>,
    values: &BTreeMap<String, Value>,
) -> Result<(), String> {
    let mut raw = json!(s);
    let allowed = fields(s, &[]);
    for (k, v) in values {
        if k == "pins" {
            *pins = serde_json::from_value::<Vec<String>>(v.clone())
                .unwrap_or_default()
                .into_iter()
                .take(3)
                .collect();
        } else if allowed.contains_key(k) {
            raw[k] = v.clone();
        }
    }
    let mut parsed =
        normalize_loaded_settings(serde_json::from_value(raw).map_err(|e| e.to_string())?);
    parsed.click_through = s.click_through;
    *s = parsed;
    Ok(())
}
fn unpack(p: &CloudProfilePayload) -> BTreeMap<String, Value> {
    let mut v: BTreeMap<String, Value> = p
        .settings
        .as_ref()
        .map(|s| serde_json::from_value(json!(s)).unwrap())
        .unwrap_or_default();
    for (k, value) in &p.extra {
        if EXTRA.contains(&k.as_str()) || k == "pins" || preferences::allowed(k, value) {
            v.insert(k.clone(), value.clone());
        }
    }
    v
}
fn write_local(app: &AppHandle, old: &mut AppSettings, new: AppSettings) -> Result<(), String> {
    if *old != new {
        save_settings(app, &new)?;
        crate::resize_pet_window(app, old, &new);
        if old.theme != new.theme {
            app.set_theme(crate::preferred_theme(&new.theme));
        }
        if old.language != new.language {
            let handle = app.clone();
            // A settings command can run on the main thread while holding the settings mutex.
            std::thread::spawn(move || {
                let app = handle.clone();
                let _ = app.run_on_main_thread(move || crate::sync_native_language(&handle));
            });
        }
        if let Some(win) = app.get_webview_window("main") {
            if (old.x, old.y) != (new.x, new.y) {
                if let (Some(x), Some(y)) = (new.x, new.y) {
                    let _ = win.set_position(tauri::PhysicalPosition::new(x, y));
                }
            }
            #[cfg(target_os = "macos")]
            crate::platform::macos_window::clamp_to_screens(&win);
            #[cfg(target_os = "windows")]
            crate::platform::windows_display::clamp_to_screens(&win);
            if old.always_on_top != new.always_on_top {
                #[cfg(target_os = "macos")]
                crate::platform::macos_window::set_always_on_top(&win, new.always_on_top);
                #[cfg(not(target_os = "macos"))]
                let _ = win.set_always_on_top(new.always_on_top);
            }
        }
        *old = new;
        emit_settings(app, old);
    }
    Ok(())
}

#[derive(Serialize, Deserialize)]
struct Archive {
    #[serde(default)]
    preferences: preferences::Preferences,
    #[serde(default)]
    position: (Option<i32>, Option<i32>),
    history: Vec<u8>,
    values: BTreeMap<String, Value>,
    desks: Vec<DeskProfile>,
    #[serde(default)]
    baseline: Option<CloudProfilePayload>,
    #[serde(default)]
    looks: Vec<Value>,
    #[serde(default)]
    pins_at: i64,
    #[serde(default)]
    edits: BTreeMap<String, i64>,
}
fn archive_file(path: &Path, key: &str) -> PathBuf {
    path.with_file_name(format!("local-{}.json", digest_hex(key)))
}

pub(super) fn sign_in(
    app: &AppHandle,
    store: &SyncStore,
    mut session: PassportSession,
    merge: Option<bool>,
    expected: Option<String>,
) -> Result<SyncStateFile, String> {
    let _running = store.running.try_lock().map_err(|_| "Busy")?;
    if store.failed {
        return Err("Recovery required".into());
    }
    let mut guard = store.state.lock().map_err(|e| e.to_string())?;
    if guard.passport.as_ref().map(|p| &p.refresh_token) != expected.as_ref() {
        return Err("Session changed".into());
    }
    let key = owner_key(&guard, &session);
    let mut next = guard.clone();
    if let Some(old) = &guard.passport {
        if old.user_id != session.user_id {
            return Err("Sign out first".into());
        }
        session.profile_updated_at = old.profile_updated_at;
        session.last_sync_at = old.last_sync_at;
        next.passport = Some(session);
        store.persist(&next)?;
        *guard = next.clone();
        return Ok(next);
    }
    let usage = app.state::<Usage>();
    let state = app.state::<AppState>();
    let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
    let library = looks::lock(app);
    let _library = library.0.lock().map_err(|e| e.to_string())?;
    let timestamps = store.file.with_file_name("preference-times.json");
    let old = Archive {
        preferences: guard.preferences.clone(),
        position: (settings.x, settings.y),
        edits: fs::read(&timestamps)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default(),
        baseline: guard.baseline.clone(),
        looks: looks::library(&store.file)?,
        pins_at: guard.pins_at,
        history: usage.backup_bytes()?,
        values: fields(&settings, &guard.pins),
        desks: settings.desk_profiles.clone(),
    };
    let mut edits = old.edits.clone();
    let mut saved = old.looks.clone();
    let journal = store.file.with_file_name("switching.json");
    let switching = guard.owner != key;
    let mut updated = settings.clone();
    if switching {
        let has_legacy = serde_json::from_slice::<Value>(&old.history)
            .map_err(|e| e.to_string())?["sync_origin"]
            .is_string();
        if (!guard.owner.is_empty() || has_legacy) && merge.is_none() {
            return Err("confirm_merge".into());
        }
        write_atomic(
            &archive_file(&store.file, &guard.owner),
            &serde_json::to_vec(&old).map_err(|e| e.to_string())?,
        )?;
        let path = archive_file(&store.file, &key);
        let target: Archive = if path.exists() {
            serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?
        } else {
            Archive {
                preferences: preferences::Preferences {
                    initialized: true,
                    ..Default::default()
                },
                position: (None, None),
                history: b"{}".to_vec(),
                values: fields(&AppSettings::default(), &[]),
                desks: vec![],
                baseline: None,
                looks: vec![],
                pins_at: 0,
                edits: Default::default(),
            }
        };
        let join = merge.unwrap_or(true);
        if !join {
            apply(&mut updated, &mut next.pins, &target.values)?;
            updated.desk_profiles = target.desks;
            next.pins_at = target.pins_at;
            next.preferences = target.preferences;
            (updated.x, updated.y) = target.position;
            saved = target.looks;
            edits = target.edits;
        } else {
            saved = looks::combine(saved, &target.looks);
            updated.desk_profiles = combine(&updated.desk_profiles, &target.desks);
        }
        if !guard.owner.is_empty() || has_legacy {
            // A crash between replacing usage, preferences and the public owner must fail closed.
            write_atomic(&journal, key.as_bytes())?;
            usage.switch_partition(&target.history, join)?;
        }
        next.baseline = target.baseline;
        next.pending_outfit = None;
        next.undo = None;

        next.owner = key.clone();
    }
    next.automatic = next.choices.get(&key).is_some_and(|c| c == "auto");
    next.queue.clear_account();
    session.profile_updated_at = next.baseline.as_ref().map_or(0, |p| p.updated_at);
    next.passport = Some(session);
    if let Err(e) = write_local(app, &mut settings, updated)
        .and_then(|_| {
            if switching && saved != old.looks {
                looks::save(app, &store.file, &saved)
            } else {
                Ok(())
            }
        })
        .and_then(|_| {
            if switching {
                write_atomic(&timestamps, &serde_json::to_vec(&edits).unwrap())
            } else {
                Ok(())
            }
        })
        .and_then(|_| store.persist(&next))
    {
        usage.switch_partition(&old.history, false)?;
        if saved != old.looks {
            looks::save(app, &store.file, &old.looks)?;
        }
        let mut rollback = settings.clone();
        apply(&mut rollback, &mut vec![], &old.values)?;
        rollback.desk_profiles = old.desks;
        (rollback.x, rollback.y) = old.position;
        write_local(app, &mut settings, rollback)?;
        write_atomic(&timestamps, &serde_json::to_vec(&old.edits).unwrap())?;
        store.persist(&guard)?;
        let _ = fs::remove_file(&journal);
        return Err(e);
    }
    *guard = next.clone();
    let _ = fs::remove_file(&journal);
    Ok(next)
}

fn combine(local: &[DeskProfile], remote: &[DeskProfile]) -> Vec<DeskProfile> {
    let mut result = local.to_vec();
    for p in remote {
        let mut value = json!(p);
        if result
            .iter()
            .any(|item| looks::same_recipe(json!(item), value.clone(), "id"))
        {
            continue;
        }
        if result.iter().any(|item| json!(item)["id"] == value["id"]) {
            value["id"] = json!((1..=u32::MAX)
                .find(|n| !result.iter().any(|v| json!(v)["id"] == *n))
                .unwrap());
        }
        let base = value["name"].as_str().unwrap().to_string();
        let mut suffix = 2;
        while result
            .iter()
            .any(|item| json!(item)["name"] == value["name"])
        {
            value["name"] = json!(format!(
                "{} ({suffix})",
                base.chars().take(34).collect::<String>()
            ));
            suffix += 1;
        }
        if let Ok(profile) = serde_json::from_value(value) {
            result.push(profile)
        }
    }
    result
}

pub(super) fn portable(
    s: &AppSettings,
    state: &SyncStateFile,
    revision: i64,
    file: &Path,
    screen: Option<preferences::Screen>,
) -> CloudProfilePayload {
    let mut settings = s.clone();
    if !looks::builtin(&json!(s)) {
        let d = AppSettings::default();
        settings.active_preset = d.active_preset;
        settings.slots = d.slots;
        settings.tints.clear();
    }
    if let Some(pending) = state.pending_outfit.as_ref().or_else(|| {
        (!looks::builtin(&json!(s)))
            .then_some(state.baseline.as_ref())
            .flatten()
    }) {
        let mut look = unpack(pending);
        look.retain(|k, _| LOOK.contains(&k.as_str()));
        let _ = apply(&mut settings, &mut vec![], &look);
    }
    let base = state.baseline.as_ref().map(unpack).unwrap_or_default();
    let mut clocks = state
        .baseline
        .as_ref()
        .map(|p| p.clocks.clone())
        .unwrap_or_default();
    let stamps: BTreeMap<String, i64> = fs::read(file.with_file_name("preference-times.json"))
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or_default();
    let mut values = fields(&settings, &state.pins);
    values.extend(
        state
            .preferences
            .values
            .iter()
            .filter(|(k, v)| preferences::allowed(k, v))
            .map(|(k, v)| (k.clone(), v.clone())),
    );
    if let Some(screen) = screen {
        screen.capture(s, &state.preferences, &mut values);
    }
    if s.x.is_none() && stamps.contains_key("windowAnchor") {
        // A deliberate reset after dragging is distinct from a new installation.
        values.insert("windowAnchor".into(), json!([10000, 10000]));
    }
    for (k, v) in &values {
        if base.get(k) != Some(v) {
            if k == "pins" && state.pins_at > 0 {
                clocks.insert(k.clone(), state.pins_at);
                continue;
            }
            clocks.insert(
                k.clone(),
                state
                    .preferences
                    .modified
                    .get(k)
                    .or_else(|| stamps.get(k))
                    .copied()
                    .unwrap_or_else(|| chrono::Utc::now().timestamp_millis()),
            );
        }
    }
    CloudProfilePayload {
        updated_at: revision,
        settings: Some(CloudSettingsSnapshot::from_settings(&settings)),
        desk_profiles: s
            .desk_profiles
            .iter()
            .filter(|p| looks::builtin(&json!(p)))
            .cloned()
            .collect(),
        extra: values
            .into_iter()
            .filter(|(k, v)| {
                EXTRA.contains(&k.as_str()) || k == "pins" || preferences::allowed(k, v)
            })
            .collect(),
        looks: looks::library(file)
            .unwrap_or_default()
            .into_iter()
            .filter(looks::builtin)
            .collect(),
        clocks,
    }
}

pub(crate) fn note_changes(path: &Path, before: &AppSettings, after: &AppSettings) {
    let path = path.with_file_name("preference-times.json");
    let mut stamps: BTreeMap<String, i64> = fs::read(&path)
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or_default();
    if (before.x, before.y) != (after.x, after.y) {
        stamps.insert("windowAnchor".into(), chrono::Utc::now().timestamp_millis());
    }
    let old = fields(before, &[]);
    let mut changed = (before.x, before.y) != (after.x, after.y);
    for (k, v) in fields(after, &[]) {
        if old.get(&k) != Some(&v) {
            stamps.insert(k, chrono::Utc::now().timestamp_millis());
            changed = true
        }
    }
    if changed {
        let _ = write_atomic(&path, &serde_json::to_vec(&stamps).unwrap());
    }
}

pub(super) fn merge_cloud(
    app: &AppHandle,
    state: &AppState,
    file: &Path,
    next: &mut SyncStateFile,
    remote: CloudProfilePayload,
    screen: Option<preferences::Screen>,
) -> Result<(), String> {
    if remote.settings.is_none() {
        return Ok(());
    }
    let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
    let library = looks::lock(app);
    let _library = library.0.lock().map_err(|e| e.to_string())?;
    let local = portable(&settings, next, 0, file, screen);
    let baseline = next.baseline.as_ref().map(unpack).unwrap_or_default();
    let defaults = fields(&AppSettings::default(), &[]);
    let mut current = fields(&settings, &next.pins);
    current.extend(local.extra.clone());

    let first = next.baseline.is_none();
    let existing =
        LOOK.iter().any(|k| current[*k] != defaults[*k]) || !settings.desk_profiles.is_empty();
    let draft = fs::read(file.with_file_name("workshop-draft.json"))
        .ok()
        .is_some_and(|v| v != b"null");
    let remote_builtin = looks::builtin(&json!(remote.settings));
    let edited: BTreeMap<String, i64> = fs::read(file.with_file_name("preference-times.json"))
        .ok()
        .and_then(|v| serde_json::from_slice(&v).ok())
        .unwrap_or_default();
    let mut accepted = BTreeMap::new();
    let mut undo = BTreeMap::new();
    for (k, v) in unpack(&remote) {
        if current.get(&k) == Some(&v) {
            continue;
        }
        let look = LOOK.contains(&k.as_str());
        if look && (!remote_builtin || !looks::builtin(&json!(*settings)) || (first && existing)) {
            continue;
        }
        let pref = preferences::allowed(&k, &v);
        if (first || !baseline.contains_key(&k))
            && (edited.contains_key(&k)
                || next.preferences.modified.contains_key(&k)
                || ((!pref || k == "windowAnchor") && current.get(&k) != defaults.get(&k)))
        {
            continue;
        }
        if !first && baseline.get(&k) == Some(&v) {
            continue;
        }
        if !first && baseline.contains_key(&k) && current.get(&k) != baseline.get(&k) {
            if local.clocks.get(&k).copied().unwrap_or(0)
                > remote.clocks.get(&k).copied().unwrap_or(remote.updated_at)
            {
                undo.insert(k, v);
                continue;
            }
        }
        if look && draft {
            next.pending_outfit = Some(remote.clone());
            continue;
        }
        if !preferences::system(&k) {
            undo.insert(k.clone(), current.get(&k).cloned().unwrap_or_default());
        }
        accepted.insert(k, v);
    }
    let mut merged = settings.clone();
    apply(&mut merged, &mut next.pins, &accepted)?;
    restore_preferences(screen, &mut merged, &mut next.preferences, &accepted);
    merged.desk_profiles = combine(
        &settings.desk_profiles,
        &remote
            .desk_profiles
            .iter()
            .filter(|p| looks::builtin(&json!(p)))
            .cloned()
            .collect::<Vec<_>>(),
    );
    let presets = looks::library(file)?;
    let union = looks::combine(presets.clone(), &remote.looks);
    if union != presets {
        looks::save(app, file, &union)?
    }
    if !undo.is_empty() {
        next.undo = Some(undo);
    }
    write_local(app, &mut settings, merged)?;
    if let Some(p) = next.passport.as_mut() {
        p.profile_updated_at = remote.updated_at;
    }
    next.baseline = Some(remote);
    Ok(())
}

fn restore_preferences(
    screen: Option<preferences::Screen>,
    s: &mut AppSettings,
    prefs: &mut preferences::Preferences,
    changes: &BTreeMap<String, Value>,
) {
    prefs.apply(changes);
    if changes.contains_key("windowAnchor")
        || changes.contains_key("scale")
        || changes.contains_key("keyboardLayout")
    {
        if let Some(screen) = screen {
            if !changes.contains_key("scale")
                && prefs.fitted.is_some_and(|(_, _, actual)| actual == s.scale)
            {
                s.scale = prefs.requested_scale.unwrap_or(s.scale);
            }
            let reset = json!([10000, 10000]);
            let anchor = changes
                .get("windowAnchor")
                .map(|v| if v.is_null() { &reset } else { v });
            screen.fit(s, prefs, anchor);
        }
    }
}

#[tauri::command]
pub fn resolve_cloud_change(
    app: AppHandle,
    window: WebviewWindow,
    store: State<'_, SyncStore>,
    action: String,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    let screen = preferences::screen(&app);
    let mut guard = store.state.lock().map_err(|e| e.to_string())?;
    if guard.passport.is_none() {
        return Err("Signed out".into());
    }
    let mut next = guard.clone();
    let state = app.state::<AppState>();
    let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
    let mut updated = settings.clone();
    if action == "undo" {
        let old = next.undo.take().ok_or("No change")?;
        apply(&mut updated, &mut next.pins, &old)?;
        restore_preferences(screen, &mut updated, &mut next.preferences, &old);
    } else if let Some(p) = next.pending_outfit.take() {
        if action == "wear" {
            let mut v = unpack(&p);
            v.retain(|k, _| LOOK.contains(&k.as_str()));
            apply(&mut updated, &mut next.pins, &v)?;
        }
    }
    write_local(&app, &mut settings, updated)?;
    store.persist(&next)?;
    *guard = next.clone();
    Ok(next)
}

#[cfg(test)]
mod preference_tests {
    use super::*;

    #[test]
    fn cloud_system_intents_never_mutate_the_local_adapter_or_permissions() {
        let source = AppSettings {
            x: Some(450),
            y: Some(-360),
            display_id: Some("private".into()),
            global_input_enabled: true,
            privacy_password_guard: false,
            keyboard_volume: 0.35,
            ..Default::default()
        };
        let mut state = SyncStateFile::default();
        let mut extras = BTreeMap::new();
        for key in [
            "autostart",
            "clickThrough",
            "cursorEnabled",
            "musicHeadphones",
            "audioBeat",
        ] {
            extras.insert(key.to_string(), json!(true));
        }
        extras.insert("cursorRestoreOnQuit".into(), json!(false));
        extras.insert("albumNotice".into(), json!(false));
        state.preferences.update(extras, false).unwrap();
        let file = std::env::temp_dir()
            .join(generate_device_id())
            .join("sync.json");
        let outgoing = portable(&source, &state, 0, &file, None);
        let mut target = AppSettings {
            global_input_enabled: false,
            privacy_password_guard: true,
            ..Default::default()
        };
        let incoming = unpack(&outgoing);
        for key in [
            "x",
            "y",
            "displayId",
            "globalInputEnabled",
            "privacyPasswordGuard",
            "telemetryEnabled",
            "accessToken",
            "skinDirectory",
        ] {
            assert!(!incoming.contains_key(key));
        }
        let mut prefs = preferences::Preferences::default();
        apply(&mut target, &mut vec![], &incoming).unwrap();
        restore_preferences(None, &mut target, &mut prefs, &incoming);
        assert_eq!(target.keyboard_volume, 0.35);
        assert!(!target.global_input_enabled && target.privacy_password_guard);
        assert!(
            !target.click_through
                && !target.music_headphones
                && !target.audio_beat
                && !target.cursor_enabled
        );
        assert!(target.cursor_restore_on_quit);
        assert_eq!(prefs.values["autostart"], true);
        assert_eq!(prefs.values["albumNotice"], false);
        // A rejected request must survive a restart and the next upload unchanged.
        let stored = SyncStateFile {
            preferences: prefs,
            baseline: Some(outgoing),
            ..Default::default()
        };
        let reopened = serde_json::from_value(serde_json::to_value(stored).unwrap()).unwrap();
        let again = portable(&target, &reopened, 0, &file, None);
        assert_eq!(again.extra["cursorEnabled"], true);
        assert_eq!(again.extra["cursorRestoreOnQuit"], false);
        assert_eq!(again.extra["autostart"], true);
    }
}
