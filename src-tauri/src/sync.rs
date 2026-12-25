pub mod account;
mod looks;
mod preferences;
pub mod scheduler;
use crate::{
    config::{
        normalize_loaded_settings, save_settings, write_atomic, AppSettings, CameraOrbit,
        WorkshopSlotSelection, RETIRED_PREFERENCES,
    },
    emit_settings,
    usage::{SyncUsageSnapshot, Totals, Usage},
    AppState,
};
use account::*;
use chrono::NaiveDate;
pub use scheduler::start;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::BTreeMap,
    fs,
    path::PathBuf,
    sync::Mutex,
    time::{SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, State, Url, WebviewWindow};

pub const DEFAULT_SYNC_API_BASE: &str = "https://taenggeu.zeromart.cc.cd";

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PassportSession {
    pub user_id: String,
    pub nickname: String,
    #[serde(default)]
    pub portrait: String,
    pub access_token: String,
    pub refresh_token: String,
    pub last_sync_at: i64,
    pub profile_updated_at: i64,
}

// Apply the same migration to local state, archived accounts and server replies.
fn current_preferences<'de, D, V>(deserializer: D) -> Result<BTreeMap<String, V>, D::Error>
where
    D: serde::Deserializer<'de>,
    V: Deserialize<'de>,
{
    let mut values = BTreeMap::<String, V>::deserialize(deserializer)?;
    for key in RETIRED_PREFERENCES {
        values.remove(key);
    }
    Ok(values)
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SyncStateFile {
    pub device_id: String,
    pub api_base: String,
    pub automatic: bool,
    pub owner: String,
    pub choices: BTreeMap<String, String>,
    pub preferences: preferences::Preferences,
    pub pins: Vec<String>,
    pub pins_at: i64,
    pub baseline: Option<CloudProfilePayload>,
    pub undo: Option<BTreeMap<String, serde_json::Value>>,
    pub pending_outfit: Option<CloudProfilePayload>,
    #[serde(default)]
    queue: scheduler::Queue,
    pub telemetry_enabled: bool,
    pub last_telemetry_date: Option<String>,
    pub passport: Option<PassportSession>,
}

impl Default for SyncStateFile {
    fn default() -> Self {
        Self {
            device_id: generate_device_id(),
            api_base: default_api_base(),
            automatic: false,
            owner: String::new(),
            choices: Default::default(),
            preferences: Default::default(),
            pins: vec![],
            pins_at: 0,
            baseline: None,
            undo: None,
            pending_outfit: None,
            queue: Default::default(),
            telemetry_enabled: false,
            last_telemetry_date: None,
            passport: None,
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudSettingsSnapshot {
    pub theme: String,
    pub language: String,
    pub sound_profile: String,
    pub keyboard_layout: String,
    pub camera_preset: String,
    pub custom_camera_orbit: Option<CameraOrbit>,
    pub posture: String,
    pub active_preset: String,
    pub slots: WorkshopSlotSelection,
    #[serde(skip_deserializing)]
    pub tints: BTreeMap<String, BTreeMap<String, String>>,
    pub cursor_skin_mode: String,
    pub cursor_preset_id: String,
}

impl CloudSettingsSnapshot {
    pub fn from_settings(s: &AppSettings) -> Self {
        Self {
            theme: s.theme.clone(),
            language: s.language.clone(),
            sound_profile: s.sound_profile.clone(),
            keyboard_layout: s.keyboard_layout.clone(),
            camera_preset: s.camera_preset.clone(),
            custom_camera_orbit: s.custom_camera_orbit,
            posture: s.posture.clone(),
            active_preset: s.active_preset.clone(),
            slots: s.slots.clone(),
            tints: BTreeMap::new(),
            cursor_skin_mode: s.cursor_skin_mode.clone(),
            cursor_preset_id: s.cursor_preset_id.clone(),
        }
    }

    #[cfg(test)]
    pub fn apply_to(&self, target: &mut AppSettings) {
        // Strictly preserve device-local fields: x, y, display_id, scale,
        // skin_directory, global_input_enabled, position_locked, click_through.
        target.theme = self.theme.clone();
        target.language = self.language.clone();
        target.sound_profile = self.sound_profile.clone();
        target.keyboard_layout = self.keyboard_layout.clone();
        target.camera_preset = self.camera_preset.clone();
        target.custom_camera_orbit = self.custom_camera_orbit;
        target.posture = self.posture.clone();
        target.active_preset = self.active_preset.clone();
        target.slots = self.slots.clone();
        target.cursor_skin_mode = self.cursor_skin_mode.clone();
        target.cursor_preset_id = self.cursor_preset_id.clone();
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudProfilePayload {
    pub updated_at: i64,
    pub settings: Option<CloudSettingsSnapshot>,
    // Required empty array in the v1 wire format. Never restore saved outfits.
    #[serde(skip_deserializing)]
    pub desk_profiles: [(); 0],
    #[serde(default, deserialize_with = "current_preferences")]
    pub extra: BTreeMap<String, serde_json::Value>,
    #[serde(default)]
    pub looks: Vec<serde_json::Value>,
    #[serde(default, deserialize_with = "current_preferences")]
    pub clocks: BTreeMap<String, i64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRequestPayload {
    pub device_id: String,
    pub usage: SyncUsageSnapshot,
    pub cloud_profile: CloudProfilePayload,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRemoteUser {
    pub nickname: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncResponsePayload {
    pub server_time: i64,
    pub accepted_days: Vec<NaiveDate>,
    pub user: Option<SyncRemoteUser>,
    #[serde(default)]
    pub own_days: BTreeMap<NaiveDate, Totals>,
    #[serde(default)]
    pub peer_days: BTreeMap<NaiveDate, Totals>,
    #[serde(default)]
    pub unlocked: BTreeMap<String, NaiveDate>,
    #[serde(default)]
    pub collection: BTreeMap<String, i64>,
    pub cloud_profile: Option<CloudProfilePayload>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPreferencesPatch {
    pub api_base: Option<String>,
    pub automatic: Option<bool>,
    pub choice: Option<String>,
    pub preferences: Option<BTreeMap<String, serde_json::Value>>,
    pub seed: Option<bool>,
    pub pins: Option<Vec<String>>,
    pub owner: Option<String>,
    pub telemetry_enabled: Option<bool>,
    pub last_telemetry_date: Option<String>,
}

pub struct SyncStore {
    file: PathBuf,
    state: Mutex<SyncStateFile>,
    vault: Box<dyn Vault>,
    running: Mutex<()>,
    failed: bool,
}

fn default_api_base() -> String {
    std::env::var("TAENGGEU_SYNC_URL")
        .ok()
        .or_else(|| option_env!("TAENGGEU_SYNC_URL").map(str::to_owned))
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_SYNC_API_BASE.into())
}

fn generate_device_id() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let mut hasher = Sha256::new();
    hasher.update(now.to_le_bytes());
    hasher.update(std::process::id().to_le_bytes());
    hasher.update(std::env::consts::OS.as_bytes());
    hasher.update(std::env::consts::ARCH.as_bytes());
    let digest = hasher.finalize();
    let hex: String = digest.iter().take(12).map(|b| format!("{b:02x}")).collect();
    format!("dev_{hex}")
}

fn sanitize_api_base(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return Ok(DEFAULT_SYNC_API_BASE.into());
    }
    if trimmed.len() > 200 || trimmed.chars().any(char::is_whitespace) {
        return Err("Invalid API URL".into());
    }
    let parsed = Url::parse(trimmed).map_err(|_| "Invalid API URL")?;
    let is_local = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1"));
    let allowed_scheme = parsed.scheme() == "https" || (parsed.scheme() == "http" && is_local);
    if !allowed_scheme
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err("API URL must use HTTPS (or localhost for development)".into());
    }
    Ok(trimmed.to_owned())
}

fn write_sync_file(path: &PathBuf, state: &SyncStateFile) -> Result<(), String> {
    let mut public = state.clone();
    public.passport = None;
    let bytes = serde_json::to_vec_pretty(&public).map_err(|e| e.to_string())?;
    write_atomic(path, &bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

trait Vault: Send + Sync {
    fn load(&self, id: &str) -> Result<Option<String>, String>;
    fn store(&self, id: &str, value: Option<&str>) -> Result<(), String>;
}

struct SystemVault;
const LOCKED: &str = "系统钥匙串不可用，请解锁后重试";

#[cfg(any(target_os = "macos", windows))]
impl SystemVault {
    fn entry(id: &str) -> Result<keyring::Entry, String> {
        let service = if cfg!(feature = "passport-lab") {
            "dev.taenggeu.passport124"
        } else {
            "TaenggeuPet.sync"
        };
        keyring::Entry::new(service, id).map_err(|_| LOCKED.into())
    }
}
#[cfg(any(target_os = "macos", windows))]
impl Vault for SystemVault {
    fn load(&self, id: &str) -> Result<Option<String>, String> {
        match Self::entry(id)?.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(LOCKED.into()),
        }
    }
    fn store(&self, id: &str, value: Option<&str>) -> Result<(), String> {
        let entry = Self::entry(id)?;
        match value {
            Some(s) => entry.set_password(s).map_err(|_| LOCKED.into()),
            None => match entry.delete_credential() {
                Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
                Err(_) => Err(LOCKED.into()),
            },
        }
    }
}
#[cfg(not(any(target_os = "macos", windows)))]
impl Vault for SystemVault {
    fn load(&self, _: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    fn store(&self, _: &str, _: Option<&str>) -> Result<(), String> {
        Err(LOCKED.into())
    }
}

fn digest_hex(value: &str) -> String {
    Sha256::digest(value.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn vault_id(state: &SyncStateFile) -> String {
    format!("{}-{}", state.device_id, digest_hex(&state.api_base))
}

impl SyncStore {
    pub fn new(file: PathBuf) -> Self {
        Self::open(file, Box::new(SystemVault))
    }
    fn open(file: PathBuf, vault: Box<dyn Vault>) -> Self {
        let mut state: SyncStateFile = fs::read(&file)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default();
        if let Some(undo) = &mut state.undo {
            for key in RETIRED_PREFERENCES {
                undo.remove(key);
            }
            if undo.is_empty() {
                state.undo = None;
            }
        }
        if state.device_id.len() < 8 {
            state.device_id = generate_device_id();
        }
        state.api_base =
            sanitize_api_base(&state.api_base).unwrap_or_else(|_| DEFAULT_SYNC_API_BASE.into());
        // Discard legacy plaintext sessions before any credential access.
        state.passport = None;
        let journal = file.with_file_name("switching.json");
        let interrupted =
            journal.exists() && fs::read_to_string(&journal).ok().as_ref() != Some(&state.owner);
        let failed = interrupted || write_sync_file(&file, &state).is_err();
        if !failed && journal.exists() {
            let _ = fs::remove_file(journal);
        }
        if !failed {
            state.passport = vault
                .load(&vault_id(&state))
                .ok()
                .flatten()
                .and_then(|raw| serde_json::from_str(&raw).ok());
        }
        if let Some(p) = &state.passport {
            let id = owner_key(&state, p);
            if state.owner.is_empty() {
                state.owner = id;
                state.automatic = false;
            } else if state.owner != id {
                state.passport = None;
                state.automatic = false;
            }
        }
        Self {
            file,
            state: Mutex::new(state),
            vault,
            running: Mutex::new(()),
            failed,
        }
    }
    fn persist(&self, state: &SyncStateFile) -> Result<(), String> {
        write_sync_file(&self.file, state)?;
        let value = state
            .passport
            .as_ref()
            .map(serde_json::to_string)
            .transpose()
            .map_err(|_| LOCKED)?;
        self.vault.store(&vault_id(state), value.as_deref())
    }
    pub fn snapshot(&self) -> Result<SyncStateFile, String> {
        if self.failed {
            return Err("无法安全更新同步配置".into());
        }
        self.state
            .lock()
            .map(|s| s.clone())
            .map_err(|_| "sync state lock poisoned".into())
    }
}

fn ensure_trusted_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() == "settings" {
        Ok(())
    } else {
        Err("Sync actions are restricted to settings window".into())
    }
}

#[tauri::command]
pub fn get_sync_state(
    window: WebviewWindow,
    store: State<'_, SyncStore>,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    store.snapshot()
}

#[tauri::command]
pub fn save_sync_session(
    window: WebviewWindow,
    store: State<'_, SyncStore>,
    app: AppHandle,
    session: PassportSession,
    merge: Option<bool>,
    expected: Option<String>,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    account::sign_in(&app, &store, session, merge, expected)
}

#[tauri::command]
pub fn clear_sync_session(
    app: AppHandle,
    window: WebviewWindow,
    store: State<'_, SyncStore>,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    let mut guard = store.state.lock().map_err(|_| "sync state lock poisoned")?;
    let mut next = guard.clone();
    let state = app.state::<AppState>();
    let settings = state.settings.lock().map_err(|e| e.to_string())?;
    next.passport = None;
    next.automatic = false;
    next.queue.clear_account();
    store.persist(&next)?;
    *guard = next.clone();
    app.state::<Usage>().signed_in.store(false, std::sync::atomic::Ordering::Release);
    drop(guard);
    emit_settings(&app, &settings);
    let _ = tauri::Emitter::emit(&app, "wear-access-changed", ());
    Ok(next)
}

#[tauri::command]
pub fn set_sync_preferences(
    window: WebviewWindow,
    store: State<'_, SyncStore>,
    patch: SyncPreferencesPatch,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    let mut guard = store.state.lock().map_err(|_| "sync state lock poisoned")?;
    let mut next = guard.clone();
    if let Some(base) = patch.api_base {
        if next.passport.is_some() {
            return Err("请先退出当前通行证".into());
        }
        next.api_base = sanitize_api_base(&base)?;
    }
    if patch.preferences.is_some()
        || patch.pins.is_some()
        || patch.choice.is_some()
        || patch.automatic.is_some()
    {
        if patch.owner.as_ref() != Some(&next.owner) {
            return Err("Session changed".into());
        }
    }
    if let Some(values) = patch.preferences {
        next.preferences
            .update(values, patch.seed.unwrap_or(false))?;
    }
    if let Some(pins) = patch.pins {
        next.pins_at = chrono::Utc::now().timestamp_millis();
        next.pins = pins.into_iter().take(3).collect();
    }
    if let Some(choice) = patch.choice {
        if next.passport.is_none() || !matches!(choice.as_str(), "once" | "auto" | "later") {
            return Err("Invalid choice".into());
        }
        next.automatic = choice == "auto";
        next.choices.insert(next.owner.clone(), choice);
    }
    if let Some(enabled) = patch.automatic {
        next.automatic = enabled && next.passport.is_some();
    }
    if let Some(enabled) = patch.telemetry_enabled {
        next.telemetry_enabled = enabled;
    }
    if let Some(date) = patch.last_telemetry_date {
        next.last_telemetry_date = Some(date);
    }
    write_sync_file(&store.file, &next)?;
    *guard = next.clone();
    drop(guard);
    Ok(next)
}

// Record only an explicit, successful local action. System reads, fallback
// paths, startup and account changes must never overwrite a declined intent.
pub(crate) fn record_intents(
    app: &AppHandle,
    edits: &[(&str, Option<bool>)],
) -> Result<(), String> {
    if edits.iter().all(|(_, v)| v.is_none()) {
        return Ok(());
    }
    let store = app.state::<SyncStore>();
    let mut guard = store.state.lock().map_err(|e| e.to_string())?;
    let mut next = guard.clone();
    let values = edits
        .iter()
        .filter_map(|(k, v)| v.map(|value| (k.to_string(), serde_json::json!(value))))
        .collect();
    next.preferences.update(values, false)?;
    if guard.preferences.values != next.preferences.values {
        write_sync_file(&store.file, &next)?;
        *guard = next;
        let _ = app.emit_to("settings", "device-preference-changed", ());
    }
    Ok(())
}

fn prepare_sync_payload(
    app: &AppHandle,
    store: State<'_, SyncStore>,
    usage: State<'_, Usage>,
    app_state: State<'_, AppState>,
) -> Result<SyncRequestPayload, String> {
    let sync = store.snapshot()?;
    if sync.owner != owner_key(&sync, sync.passport.as_ref().ok_or("Not signed in")?) {
        return Err("Session changed".into());
    }
    if !sync.choices.contains_key(&sync.owner) {
        return Err("Choose sync scope".into());
    }
    let usage_snapshot = usage.export_sync_snapshot(digest_hex(&sync.device_id))?;
    let settings = app_state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?
        .clone();
    let updated_at = sync
        .passport
        .as_ref()
        .ok_or("Not signed in")?
        .profile_updated_at;
    Ok(SyncRequestPayload {
        device_id: sync.device_id.clone(),
        usage: usage_snapshot,
        cloud_profile: portable(
            &settings,
            &sync,
            updated_at,
            &store.file,
            preferences::screen(app),
        ),
    })
}

fn apply_sync_response(
    app: AppHandle,
    expected: &str,
    store: State<'_, SyncStore>,
    usage: State<'_, Usage>,
    app_state: State<'_, AppState>,
    response: SyncResponsePayload,
) -> Result<SyncStateFile, String> {
    // Monitor lookup can dispatch to the main thread. Keep it outside the
    // sync lock so the settings window can still service a snapshot request.
    let screen = preferences::screen(&app);
    let mut sync_guard = store.state.lock().map_err(|_| "sync state lock poisoned")?;
    if sync_guard
        .passport
        .as_ref()
        .map(|p| p.refresh_token.as_str())
        != Some(expected)
    {
        return Err("Session changed".into());
    }
    usage.apply_sync_merge(
        response.own_days,
        response.peer_days,
        response.unlocked,
        response.collection,
    )?;

    let mut next_sync = sync_guard.clone();
    if let Some(remote) = response.cloud_profile {
        merge_cloud(
            &app,
            &app_state,
            &store.file,
            &mut next_sync,
            remote,
            screen,
        )?;
    }
    if let Some(passport) = next_sync.passport.as_mut() {
        passport.last_sync_at = response.server_time;
        if let Some(user) = response.user {
            passport.nickname = user.nickname;
        }
    }

    store.persist(&next_sync)?;
    if sync_guard.preferences.values != next_sync.preferences.values {
        let options: BTreeMap<_, _> = next_sync
            .preferences
            .values
            .iter()
            .filter(|(k, v)| {
                preferences::allowed(k, v)
                    && !preferences::system(k)
                    && k.as_str() != "windowAnchor"
            })
            .collect();
        if !options.is_empty() {
            let _ = app.emit_to("main", "portable-options", options);
        }
    }
    *sync_guard = next_sync.clone();
    drop(sync_guard);
    Ok(next_sync)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Clone, Default)]
    struct Memory(std::sync::Arc<Mutex<Option<String>>>);
    impl Vault for Memory {
        fn load(&self, _: &str) -> Result<Option<String>, String> {
            Ok(self.0.lock().unwrap().clone())
        }
        fn store(&self, _: &str, value: Option<&str>) -> Result<(), String> {
            *self.0.lock().unwrap() = value.map(String::from);
            Ok(())
        }
    }

    #[test]
    fn upgrade_removes_retired_preferences_and_clocks_across_restarts() {
        use serde_json::json;
        let dir = std::env::temp_dir().join(generate_device_id());
        fs::create_dir(&dir).unwrap();
        let file = dir.join("sync.json");
        let vault = Memory::default();
        let session = PassportSession {
            user_id: "example".into(),
            refresh_token: "private".into(),
            ..Default::default()
        };
        vault.store("", Some(&json!(session).to_string())).unwrap();
        let mut state = SyncStateFile {
            api_base: "https://taenggeu-pet.pages.dev".into(),
            automatic: true,
            pins: vec!["first-day".into()],
            ..Default::default()
        };
        state.owner = owner_key(&state, &session);
        let mut values = json!({"albumNotice":false, "cursorEnabled":true});
        let mut clocks = json!({"albumNotice":101, "cursorEnabled":102});
        for key in RETIRED_PREFERENCES {
            values[key] = json!(true);
            clocks[key] = json!(100);
        }
        let mut old = json!(state);
        old["preferences"] = json!({"initialized":true, "values":values, "modified":clocks});
        old["undo"] = values.clone();
        old["baseline"] = json!({"updatedAt":42,"extra":values,"clocks":clocks});
        old["pendingOutfit"] = old["baseline"].clone();
        fs::write(&file, old.to_string()).unwrap();
        for (name, data) in [("settings.json", values), ("preference-times.json", clocks)] {
            let path = dir.join(name);
            fs::write(&path, data.to_string()).unwrap();
            crate::config::clean_preference_file(&path);
            let clean: serde_json::Value =
                serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            assert_eq!(clean.as_object().unwrap().len(), 2);
            assert_eq!(clean["albumNotice"], data["albumNotice"]);
        }
        for _ in 0..2 {
            let store = SyncStore::open(file.clone(), Box::new(vault.clone()));
            let mut loaded = store.snapshot().unwrap();
            assert_eq!(loaded.owner, state.owner);
            assert_eq!(loaded.device_id, state.device_id);
            assert_eq!(loaded.api_base, state.api_base);
            assert!(loaded.automatic);
            assert_eq!(loaded.pins, state.pins);
            assert_eq!(loaded.passport.as_ref().unwrap().refresh_token, "private");
            let public = fs::read_to_string(&file).unwrap();
            assert!(!public.contains("private"));
            // Old cloud data may reappear on the first stale revision response.
            loaded.baseline = serde_json::from_value(old["baseline"].clone()).unwrap();
            let wire = portable(&AppSettings::default(), &loaded, 42, &file, None);
            assert_eq!(wire.extra["albumNotice"], false);
            assert_eq!(wire.clocks["albumNotice"], 101);
            assert_eq!(wire.extra["cursorEnabled"], true);
            assert_eq!(wire.clocks["cursorEnabled"], 102);
            for key in RETIRED_PREFERENCES {
                assert!(!public.contains(key));
                assert!(!wire.extra.contains_key(key));
                assert!(!wire.clocks.contains_key(key));
            }
        }
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn vault_only_and_legacy_cleanup() {
        let file = std::env::temp_dir().join(generate_device_id());
        let vault = Memory::default();
        let old = SyncStateFile {
            passport: Some(PassportSession {
                access_token: "secret-access".into(),
                refresh_token: "secret-refresh".into(),
                ..Default::default()
            }),
            ..Default::default()
        };
        fs::write(&file, serde_json::to_vec(&old).unwrap()).unwrap();
        let store = SyncStore::open(file.clone(), Box::new(vault.clone()));
        assert!(store.snapshot().unwrap().passport.is_none());
        assert!(!fs::read_to_string(&file).unwrap().contains("secret"));
        store.persist(&old).unwrap();
        assert!(!fs::read_to_string(&file).unwrap().contains("secret"));
        let reopened = SyncStore::open(file.clone(), Box::new(vault.clone()));
        assert_eq!(
            reopened.snapshot().unwrap().passport.unwrap().refresh_token,
            "secret-refresh"
        );
        store.persist(&store.snapshot().unwrap()).unwrap();
        assert!(vault.load("").unwrap().is_none());
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn locked_vault_never_falls_back_to_file() {
        struct Locked;
        impl Vault for Locked {
            fn load(&self, _: &str) -> Result<Option<String>, String> {
                Err(LOCKED.into())
            }
            fn store(&self, _: &str, _: Option<&str>) -> Result<(), String> {
                Err(LOCKED.into())
            }
        }
        let file = std::env::temp_dir().join(generate_device_id());
        let store = SyncStore::open(file.clone(), Box::new(Locked));
        let mut state = store.snapshot().unwrap();
        assert!(!state.telemetry_enabled && !state.automatic);
        state.passport = Some(PassportSession {
            refresh_token: "secret-refresh".into(),
            ..Default::default()
        });
        assert!(store.persist(&state).is_err());
        assert!(!fs::read_to_string(&file).unwrap().contains("secret"));
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn legacy_desks_and_colors_are_discarded_on_load_and_sync() {
        let old = serde_json::json!({
            "deskProfiles": [{"id":1, "name":"old"}],
            "tints": {"music-headphones":{"shell":"#ff0000"}},
            "mouseTheme":"walnut-65"
        });
        let local: AppSettings = serde_json::from_value(old.clone()).unwrap();
        assert_eq!(local.mouse_theme.as_deref(), Some("walnut-65"));
        assert!(local.tints.is_empty());
        assert!(serde_json::json!(local).get("deskProfiles").is_none());
        let mut settings = serde_json::json!(CloudSettingsSnapshot::from_settings(&local));
        settings["tints"] = old["tints"].clone();
        let remote: CloudProfilePayload = serde_json::from_value(serde_json::json!({
            "updatedAt":1, "settings":settings, "deskProfiles":old["deskProfiles"]
        })).unwrap();
        let wire = serde_json::json!(remote);
        assert_eq!(wire["deskProfiles"], serde_json::json!([]));
        assert_eq!(wire["settings"]["tints"], serde_json::json!({}));
    }

    #[test]
    fn cloud_settings_apply_preserves_device_local_fields() {
        let mut local = AppSettings {
            x: Some(320),
            y: Some(180),
            display_id: Some("display-1".into()),
            scale: 1.35,
            skin_directory: Some("local-only".into()),
            global_input_enabled: false,
            position_locked: true,
            theme: "light".into(),
            active_preset: "classic-fresh-taenggeu".into(),
            ..AppSettings::default()
        };
        let remote = CloudSettingsSnapshot {
            theme: "dark".into(),
            language: "en".into(),
            sound_profile: "thock".into(),
            keyboard_layout: "75".into(),
            camera_preset: "front-closeup".into(),
            custom_camera_orbit: None,
            posture: "sitting".into(),
            active_preset: "weekend-taenggeu".into(),
            slots: WorkshopSlotSelection::default(),
            tints: BTreeMap::new(),
            cursor_skin_mode: "preset".into(),
            cursor_preset_id: "sauna-cozy-cursor".into(),
        };
        remote.apply_to(&mut local);
        assert_eq!(local.x, Some(320));
        assert_eq!(local.y, Some(180));
        assert_eq!(local.display_id.as_deref(), Some("display-1"));
        assert_eq!(local.scale, 1.35);
        assert!(!local.global_input_enabled);
        assert_eq!(local.skin_directory, Some("local-only".into()));
        let snapshot = serde_json::to_value(CloudSettingsSnapshot::from_settings(&local)).unwrap();
        for key in [
            "x",
            "y",
            "displayId",
            "scale",
            "globalInputEnabled",
            "skinDirectory",
        ] {
            assert!(snapshot.get(key).is_none());
        }
        assert!(local.position_locked);
        assert_eq!(local.theme, "dark");
        assert_eq!(local.active_preset, "weekend-taenggeu");
        assert_eq!(local.sound_profile, "thock");
    }

    #[test]
    fn api_base_validation_enforces_https_or_localhost() {
        assert_eq!(
            sanitize_api_base(DEFAULT_SYNC_API_BASE).unwrap(),
            DEFAULT_SYNC_API_BASE
        );
        assert!(sanitize_api_base("ftp://invalid").is_err());
    }
}

#[tauri::command]
pub async fn save_passport_file(
    window: WebviewWindow,
    format: String,
    content: String,
    display: Option<bool>,
) -> Result<(), String> {
    use base64::Engine;
    use tauri_plugin_dialog::DialogExt;
    ensure_trusted_window(&window)?;
    let bytes = match format.as_str() {
        "png" => base64::engine::general_purpose::STANDARD
            .decode(content)
            .map_err(|_| "Invalid card")?,
        "json" => content.into_bytes(),
        _ => return Err("Invalid format".into()),
    };
    let filename = if format == "png" && display == Some(true) {
        "taenggeu-display.png".to_string()
    } else {
        format!("taenggeu-private.{format}")
    };
    tauri::async_runtime::spawn_blocking(move || {
        let file = window
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter("Taenggeu", &[&format])
            .set_file_name(filename)
            .blocking_save_file()
            .ok_or("Cancelled")?;
        let path = file.into_path().map_err(|e| e.to_string())?;
        if path.extension().and_then(|ext| ext.to_str()) != Some(format.as_str()) {
            return Err("Invalid extension".into());
        }
        write_atomic(&path, &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}
