pub mod scheduler;
use crate::{
    config::{
        normalize_loaded_settings, save_settings, write_atomic, AppSettings, CameraOrbit,
        WorkshopSlotSelection,
    },
    emit_settings,
    profiles::DeskProfile,
    usage::{SyncUsageSnapshot, Totals, Usage},
    AppState,
};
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
use tauri::{AppHandle, State, Url, WebviewWindow};

pub const DEFAULT_SYNC_API_BASE: &str = "https://taenggeu-pet.pages.dev";

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct PassportSession {
    pub user_id: String,
    pub nickname: String,
    pub email: Option<String>,
    pub share_code: Option<String>,
    pub share_enabled: bool,
    pub access_token: String,
    pub refresh_token: String,
    pub last_sync_at: i64,
    pub profile_updated_at: i64,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SyncStateFile {
    pub device_id: String,
    pub api_base: String,
    pub automatic: bool,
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
            tints: s.tints.clone(),
            cursor_skin_mode: s.cursor_skin_mode.clone(),
            cursor_preset_id: s.cursor_preset_id.clone(),
        }
    }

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
        target.tints = self.tints.clone();
        target.cursor_skin_mode = self.cursor_skin_mode.clone();
        target.cursor_preset_id = self.cursor_preset_id.clone();
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CloudProfilePayload {
    pub updated_at: i64,
    pub settings: Option<CloudSettingsSnapshot>,
    pub desk_profiles: Vec<DeskProfile>,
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
    pub email: Option<String>,
    pub share_code: Option<String>,
    pub share_enabled: bool,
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
        keyring::Entry::new("TaenggeuPet.sync", id).map_err(|_| LOCKED.into())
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
        if state.device_id.len() < 8 {
            state.device_id = generate_device_id();
        }
        state.api_base =
            sanitize_api_base(&state.api_base).unwrap_or_else(|_| DEFAULT_SYNC_API_BASE.into());
        // Discard legacy plaintext sessions before any credential access.
        state.passport = None;
        let failed = write_sync_file(&file, &state).is_err();
        if !failed {
            state.passport = vault
                .load(&vault_id(&state))
                .ok()
                .flatten()
                .and_then(|raw| serde_json::from_str(&raw).ok());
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
    session: PassportSession,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    let mut guard = store.state.lock().map_err(|_| "sync state lock poisoned")?;
    let mut next = guard.clone();
    if next.passport.as_ref().map(|old| &old.user_id) != Some(&session.user_id) {
        next.automatic = false;
        next.queue.clear_account();
    }
    next.passport = Some(session);
    store.persist(&next)?;
    *guard = next.clone();
    drop(guard);
    Ok(next)
}

#[tauri::command]
pub fn clear_sync_session(
    window: WebviewWindow,
    store: State<'_, SyncStore>,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    let mut guard = store.state.lock().map_err(|_| "sync state lock poisoned")?;
    let mut next = guard.clone();
    next.passport = None;
    next.automatic = false;
    next.queue.clear_account();
    store.persist(&next)?;
    *guard = next.clone();
    drop(guard);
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

fn prepare_sync_payload(
    store: State<'_, SyncStore>,
    usage: State<'_, Usage>,
    app_state: State<'_, AppState>,
) -> Result<SyncRequestPayload, String> {
    let sync = store.snapshot()?;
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
        device_id: sync.device_id,
        usage: usage_snapshot,
        cloud_profile: CloudProfilePayload {
            updated_at,
            settings: Some(CloudSettingsSnapshot::from_settings(&settings)),
            desk_profiles: settings.desk_profiles,
        },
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
    let local_profile_ts = next_sync
        .passport
        .as_ref()
        .map(|p| p.profile_updated_at)
        .unwrap_or(0);

    if let Some(cloud_profile) = response.cloud_profile {
        if cloud_profile.updated_at > local_profile_ts {
            let mut settings_guard = app_state
                .settings
                .lock()
                .map_err(|_| "settings lock poisoned")?;
            let mut merged = settings_guard.clone();
            if let Some(cloud_settings) = cloud_profile.settings {
                cloud_settings.apply_to(&mut merged);
            }
            merged.desk_profiles = cloud_profile.desk_profiles;
            merged = normalize_loaded_settings(merged);
            let mut local = settings_guard.clone();
            CloudSettingsSnapshot::from_settings(&merged).apply_to(&mut local);
            local.desk_profiles = merged.desk_profiles;
            let merged = local;
            save_settings(&app, &merged)?;
            *settings_guard = merged.clone();
            drop(settings_guard);
            emit_settings(&app, &merged);
            if let Some(passport) = next_sync.passport.as_mut() {
                passport.profile_updated_at = cloud_profile.updated_at;
            }
        }
    }

    if let Some(passport) = next_sync.passport.as_mut() {
        passport.last_sync_at = response.server_time;
        if let Some(user) = response.user {
            passport.nickname = user.nickname;
            passport.email = user.email;
            passport.share_code = user.share_code;
            passport.share_enabled = user.share_enabled;
        }
    }

    store.persist(&next_sync)?;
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
    tauri::async_runtime::spawn_blocking(move || {
        let file = window
            .dialog()
            .file()
            .set_parent(&window)
            .add_filter("Taenggeu", &[&format])
            .set_file_name(format!("taenggeu-private.{format}"))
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
