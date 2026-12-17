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

pub const DEFAULT_SYNC_API_BASE: &str = "https://taenggeu-pet.pages.dev";

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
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

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct SyncStateFile {
    pub device_id: String,
    pub api_base: String,
    pub telemetry_enabled: bool,
    pub last_telemetry_date: Option<String>,
    pub passport: Option<PassportSession>,
}

impl Default for SyncStateFile {
    fn default() -> Self {
        Self {
            device_id: generate_device_id(),
            api_base: default_api_base(),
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
    pub user: Option<SyncRemoteUser>,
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
    pub telemetry_enabled: Option<bool>,
    pub last_telemetry_date: Option<String>,
}

pub struct SyncStore {
    file: PathBuf,
    state: Mutex<SyncStateFile>,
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
    if !allowed_scheme || parsed.host_str().is_none() || !parsed.username().is_empty() {
        return Err("API URL must use HTTPS (or localhost for development)".into());
    }
    Ok(trimmed.to_owned())
}

fn write_sync_file(path: &PathBuf, state: &SyncStateFile) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
    write_atomic(path, &bytes)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    }
    Ok(())
}

impl SyncStore {
    pub fn new(file: PathBuf) -> Self {
        let mut state: SyncStateFile = fs::read(&file)
            .ok()
            .and_then(|raw| serde_json::from_slice(&raw).ok())
            .unwrap_or_default();
        if state.device_id.trim().len() < 8 {
            state.device_id = generate_device_id();
            let _ = write_sync_file(&file, &state);
        }
        if state.api_base.trim().is_empty() {
            state.api_base = default_api_base();
        }
        Self {
            file,
            state: Mutex::new(state),
        }
    }

    pub fn snapshot(&self) -> Result<SyncStateFile, String> {
        self.state
            .lock()
            .map(|s| s.clone())
            .map_err(|_| "sync state lock poisoned".into())
    }
}

fn ensure_trusted_window(window: &WebviewWindow) -> Result<(), String> {
    if matches!(window.label(), "settings" | "main") {
        Ok(())
    } else {
        Err("Sync actions are restricted to settings and main windows".into())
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
    app: AppHandle,
    window: WebviewWindow,
    store: State<'_, SyncStore>,
    session: PassportSession,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    let mut guard = store
        .state
        .lock()
        .map_err(|_| "sync state lock poisoned")?;
    let mut next = guard.clone();
    next.passport = Some(session);
    write_sync_file(&store.file, &next)?;
    *guard = next.clone();
    drop(guard);
    let _ = app.emit("taeng-sync-state", &next);
    Ok(next)
}

#[tauri::command]
pub fn clear_sync_session(
    app: AppHandle,
    window: WebviewWindow,
    store: State<'_, SyncStore>,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    let mut guard = store
        .state
        .lock()
        .map_err(|_| "sync state lock poisoned")?;
    let mut next = guard.clone();
    next.passport = None;
    write_sync_file(&store.file, &next)?;
    *guard = next.clone();
    drop(guard);
    let _ = app.emit("taeng-sync-state", &next);
    Ok(next)
}

#[tauri::command]
pub fn set_sync_preferences(
    app: AppHandle,
    window: WebviewWindow,
    store: State<'_, SyncStore>,
    patch: SyncPreferencesPatch,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    let mut guard = store
        .state
        .lock()
        .map_err(|_| "sync state lock poisoned")?;
    let mut next = guard.clone();
    if let Some(base) = patch.api_base {
        next.api_base = sanitize_api_base(&base)?;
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
    let _ = app.emit("taeng-sync-state", &next);
    Ok(next)
}

#[tauri::command]
pub fn prepare_sync_payload(
    window: WebviewWindow,
    store: State<'_, SyncStore>,
    usage: State<'_, Usage>,
    app_state: State<'_, AppState>,
) -> Result<SyncRequestPayload, String> {
    ensure_trusted_window(&window)?;
    let sync = store.snapshot()?;
    let usage_snapshot = usage.export_sync_snapshot()?;
    let settings = app_state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?
        .clone();
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    let updated_at = sync
        .passport
        .as_ref()
        .map(|p| p.profile_updated_at.max(1))
        .unwrap_or(now_ms);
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

#[tauri::command]
pub fn apply_sync_response(
    app: AppHandle,
    window: WebviewWindow,
    store: State<'_, SyncStore>,
    usage: State<'_, Usage>,
    app_state: State<'_, AppState>,
    response: SyncResponsePayload,
) -> Result<SyncStateFile, String> {
    ensure_trusted_window(&window)?;
    usage.apply_sync_merge(response.peer_days, response.unlocked, response.collection)?;

    let mut sync_guard = store
        .state
        .lock()
        .map_err(|_| "sync state lock poisoned")?;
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
            if !cloud_profile.desk_profiles.is_empty() {
                merged.desk_profiles = cloud_profile.desk_profiles;
            }
            merged = normalize_loaded_settings(merged);
            merged.click_through = settings_guard.click_through;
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

    write_sync_file(&store.file, &next_sync)?;
    *sync_guard = next_sync.clone();
    drop(sync_guard);
    let _ = app.emit("taeng-sync-state", &next_sync);
    Ok(next_sync)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cloud_settings_apply_preserves_device_local_fields() {
        let mut local = AppSettings {
            x: Some(320),
            y: Some(180),
            display_id: Some("display-1".into()),
            scale: 1.35,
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
