use crate::locale::{normalize_language, SYSTEM};
use serde::{Deserialize, Deserializer, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkshopSlotSelection {
    pub body_finish: Option<String>,
    pub shell: Option<String>,
    pub face: Option<String>,
    pub headwear: Option<String>,
    pub eyewear: Option<String>,
    pub keyboard: Option<String>,
}

impl Default for WorkshopSlotSelection {
    fn default() -> Self {
        Self {
            body_finish: Some("fresh-ivory".to_string()),
            shell: Some("yellow-jagged-shell".to_string()),
            face: Some("official-omega".to_string()),
            headwear: None,
            eyewear: None,
            keyboard: Some("cream-65".to_string()),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct CameraOrbit {
    yaw: f64,
    pitch: f64,
}

impl CameraOrbit {
    fn normalized(self) -> Self {
        Self {
            yaw: self.yaw % std::f64::consts::TAU,
            pitch: self.pitch.clamp(0.04, 1.45),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub display_id: Option<String>,
    pub scale: f64,
    // Existing settings predate the welcome flow. Fresh installs use Default below.
    #[serde(default = "legacy_onboarding_default")]
    pub onboarding_completed: bool,
    // Beta 3 saved false even after showing the tour. Preserve incomplete progress.
    #[serde(default = "legacy_onboarding_default")]
    pub onboarding_shown: bool,
    pub pet_scale: f64,
    pub theme: String,
    pub auto_update_check: bool,
    pub update_check_hours: u32,
    #[serde(deserialize_with = "deserialize_language")]
    pub language: String,
    pub keyboard_volume: f64,
    pub interaction_volume: f64,
    pub sound_profile: String,
    pub sound_enabled: bool,
    pub music_headphones: bool,
    pub audio_beat: bool,
    pub taeyeon_stars: bool,
    #[serde(default = "default_opacity")]
    pub opacity: f64,
    pub keyboard_scale: f64,
    pub mouse_scale: f64,
    pub mouse_gap: f64,
    pub always_on_top: bool,
    pub click_through: bool,
    pub show_mouse_click_hints: bool,
    pub show_mouse_wheel_hints: bool,
    pub show_key_bubbles: bool,
    pub keyboard_horizontal: bool,
    pub position_locked: bool,
    pub global_input_enabled: bool,
    pub privacy_password_guard: bool,
    pub power_save_fullscreen: bool,
    pub hide_on_fullscreen: bool,
    pub skin_directory: Option<PathBuf>,
    pub keyboard_layout: String,
    pub camera_preset: String,
    pub custom_camera_orbit: Option<CameraOrbit>,
    pub body_variant: String,
    pub posture: String,
    pub active_preset: String,
    pub slots: WorkshopSlotSelection,
    pub mouse_theme: Option<String>,
    #[serde(skip_deserializing)]
    pub tints: BTreeMap<String, BTreeMap<String, String>>,
    pub fps_cap: u32,
    pub cursor_enabled: bool,
    pub cursor_skin_mode: String,
    pub cursor_preset_id: String,
    pub cursor_size: u32,
}

fn legacy_onboarding_default() -> bool {
    true
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            display_id: None,
            scale: 1.0,
            onboarding_completed: false,
            onboarding_shown: false,
            pet_scale: 1.0,
            theme: "system".to_string(),
            auto_update_check: true,
            update_check_hours: 6,
            language: SYSTEM.to_string(),
            keyboard_volume: 1.0,
            interaction_volume: 0.65,
            sound_profile: "cream".into(),
            sound_enabled: false,
            music_headphones: false,
            audio_beat: false,
            taeyeon_stars: true,
            opacity: default_opacity(),
            keyboard_scale: 1.0,
            mouse_scale: 1.0,
            mouse_gap: 1.0,
            always_on_top: true,
            click_through: false,
            show_mouse_click_hints: false,
            show_mouse_wheel_hints: false,
            show_key_bubbles: false,
            keyboard_horizontal: false,
            position_locked: false,
            global_input_enabled: true,
            privacy_password_guard: true,
            power_save_fullscreen: true,
            hide_on_fullscreen: false,
            skin_directory: None,
            keyboard_layout: "65".to_string(),
            custom_camera_orbit: None,
            camera_preset: "classic-desk".to_string(),
            body_variant: "regular".to_string(),
            posture: "standing".to_string(),
            active_preset: "classic-fresh-taenggeu".to_string(),
            slots: WorkshopSlotSelection::default(),
            mouse_theme: None,
            tints: BTreeMap::new(),
            fps_cap: 60,
            cursor_enabled: false,
            cursor_skin_mode: "follow-pet".into(),
            cursor_preset_id: "classic-fresh-cursor".into(),
            cursor_size: 40,
        }
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferencesPatch {
    pub onboarding_completed: Option<bool>,
    pub onboarding_shown: Option<bool>,
    pub pet_scale: Option<f64>,
    pub scale: Option<f64>,
    pub keyboard_scale: Option<f64>,
    pub mouse_scale: Option<f64>,
    pub mouse_gap: Option<f64>,
    pub opacity: Option<f64>,
    pub camera_preset: Option<String>,
    pub custom_camera_orbit: Option<CameraOrbit>,
    pub keyboard_layout: Option<String>,
    pub posture: Option<String>,
    pub fps_cap: Option<u32>,
    pub cursor_enabled: Option<bool>,
    pub cursor_skin_mode: Option<String>,
    pub cursor_preset_id: Option<String>,
    pub cursor_size: Option<u32>,
    pub theme: Option<String>,
    pub auto_update_check: Option<bool>,
    pub update_check_hours: Option<u32>,
    pub language: Option<String>,
    pub keyboard_volume: Option<f64>,
    pub interaction_volume: Option<f64>,
    pub sound_profile: Option<String>,
    pub sound_enabled: Option<bool>,
    pub music_headphones: Option<bool>,
    pub audio_beat: Option<bool>,
    pub taeyeon_stars: Option<bool>,
    pub always_on_top: Option<bool>,
    pub click_through: Option<bool>,
    pub show_mouse_click_hints: Option<bool>,
    pub show_mouse_wheel_hints: Option<bool>,
    pub show_key_bubbles: Option<bool>,
    pub keyboard_horizontal: Option<bool>,
    pub position_locked: Option<bool>,
    pub global_input_enabled: Option<bool>,
    pub privacy_password_guard: Option<bool>,
    pub power_save_fullscreen: Option<bool>,
    pub hide_on_fullscreen: Option<bool>,
}

impl PreferencesPatch {
    pub fn apply(self, settings: &mut AppSettings) {
        if let Some(value) = self.cursor_enabled {
            settings.cursor_enabled = value;
        }
        if let Some(value) = self.cursor_skin_mode {
            settings.cursor_skin_mode = value;
        }
        if let Some(value) = self.cursor_preset_id {
            settings.cursor_preset_id = value;
        }
        if let Some(value) = self.cursor_size {
            settings.cursor_size = value.clamp(24, 64);
        }
        if self.onboarding_shown == Some(true) {
            settings.onboarding_shown = true;
        }
        if let Some(value) = self.onboarding_completed {
            settings.onboarding_completed = value;
        }
        if let Some(value) = self.pet_scale {
            settings.pet_scale = clamp_desk_scale(value);
        }
        if let Some(value) = self.scale {
            settings.scale = clamp_scale(value);
        }
        if let Some(value) = self.keyboard_scale {
            settings.keyboard_scale = clamp_desk_scale(value);
        }
        if let Some(value) = self.mouse_scale {
            settings.mouse_scale = clamp_desk_scale(value);
        }
        if let Some(value) = self.mouse_gap {
            settings.mouse_gap = clamp_mouse_gap(value);
        }
        if let Some(value) = self.opacity {
            settings.opacity = clamp_opacity(value);
        }
        if let Some(value) = self.camera_preset {
            settings.camera_preset = normalize_camera_preset(&value);
            settings.custom_camera_orbit = None;
        } else if let Some(orbit) = self.custom_camera_orbit {
            settings.custom_camera_orbit = Some(orbit.normalized());
        }
        if let Some(value) = self.keyboard_layout {
            settings.keyboard_layout = normalize_keyboard_layout(&value);
        }
        if let Some(value) = self.posture {
            settings.posture = normalize_posture(&value);
        }
        if let Some(value) = self.fps_cap {
            settings.fps_cap = clamp_fps_cap(value);
        }
        if let Some(value) = self.theme {
            settings.theme = normalize_theme(&value);
        }
        if let Some(enabled) = self.auto_update_check {
            settings.auto_update_check = enabled;
        }
        if let Some(hours) = self.update_check_hours {
            settings.update_check_hours = normalize_update_hours(hours);
        }
        if let Some(value) = self.language {
            settings.language = normalize_language(&value).to_string();
        }
        if let Some(value) = self.keyboard_volume {
            settings.keyboard_volume = value.clamp(0.0, 1.0);
        }
        if let Some(value) = self.interaction_volume {
            settings.interaction_volume = value.clamp(0.0, 1.0);
        }
        if let Some(value) = self.sound_profile {
            settings.sound_profile = normalize_profile(value);
        }
        if let Some(value) = self.sound_enabled {
            settings.sound_enabled = value;
        }
        if let Some(value) = self.always_on_top {
            settings.always_on_top = value;
        }
        if let Some(value) = self.click_through {
            settings.click_through = value;
        }
        if let Some(value) = self.show_mouse_click_hints {
            settings.show_mouse_click_hints = value;
        }
        if let Some(value) = self.show_mouse_wheel_hints {
            settings.show_mouse_wheel_hints = value;
        }
        if let Some(value) = self.show_key_bubbles {
            settings.show_key_bubbles = value;
        }
        if let Some(value) = self.keyboard_horizontal {
            settings.keyboard_horizontal = value;
        }
        if let Some(value) = self.position_locked {
            settings.position_locked = value;
        }
        if let Some(value) = self.global_input_enabled {
            settings.global_input_enabled = value;
        }
        if let Some(value) = self.privacy_password_guard {
            settings.privacy_password_guard = value;
        }
        if let Some(value) = self.power_save_fullscreen {
            settings.power_save_fullscreen = value;
        }
        if let Some(value) = self.taeyeon_stars {
            settings.taeyeon_stars = value;
        }
        if let Some(value) = self.audio_beat {
            settings.audio_beat = value;
        }
        if let Some(value) = self.music_headphones {
            settings.music_headphones = value;
        }
        if let Some(value) = self.hide_on_fullscreen {
            settings.hide_on_fullscreen = value;
        }
    }
}

fn deserialize_language<'de, D: Deserializer<'de>>(deserializer: D) -> Result<String, D::Error> {
    let raw = serde_json::Value::deserialize(deserializer)?;
    Ok(normalize_language(raw.as_str().unwrap_or(SYSTEM)).to_string())
}

fn normalize_update_hours(hours: u32) -> u32 {
    match hours {
        0 | 1 | 6 | 24 => hours,
        _ => 6,
    }
}

fn normalize_theme(raw: &str) -> String {
    match raw {
        "light" | "dark" => raw.to_string(),
        _ => "system".to_string(),
    }
}

pub fn normalize_keyboard_layout(raw: &str) -> String {
    match raw {
        "65" | "75" | "108" => raw.to_string(),
        _ => "65".to_string(),
    }
}

pub fn normalize_camera_preset(raw: &str) -> String {
    match raw {
        "classic-desk"
        | "front-closeup"
        | "front-left"
        | "front-right"
        | "corner-peek"
        | "side-left"
        | "side-right"
        | "back-view"
        | "top-down"
        | "low-angle" => raw.to_string(),
        _ => "classic-desk".to_string(),
    }
}

pub fn normalize_body_variant(_raw: &str) -> String {
    "regular".to_string()
}

fn default_opacity() -> f64 {
    1.0
}

pub fn clamp_scale(raw: f64) -> f64 {
    if raw.is_finite() {
        raw.clamp(0.4, 1.6)
    } else {
        1.0
    }
}

pub fn clamp_opacity(raw: f64) -> f64 {
    if raw.is_finite() {
        raw.clamp(0.3, 1.0)
    } else {
        default_opacity()
    }
}

pub fn clamp_fps_cap(raw: u32) -> u32 {
    raw.clamp(12, 120)
}

fn clamp_mouse_gap(raw: f64) -> f64 {
    if raw.is_finite() {
        raw.clamp(0.5, 1.75)
    } else {
        1.0
    }
}

pub fn clamp_desk_scale(raw: f64) -> f64 {
    if raw.is_finite() {
        raw.clamp(0.65, 1.45)
    } else {
        1.0
    }
}

pub fn normalize_posture(raw: &str) -> String {
    match raw {
        "standing" | "sitting" | "auto" => raw.to_string(),
        _ => "standing".to_string(),
    }
}

pub fn config_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir().join("taenggeu-pet"))
}

pub fn config_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("settings.json")
}

pub(crate) const RETIRED_PREFERENCES: [&str; 4] = [
    "cursorKeepTextBeam",
    "cursorRestoreOnQuit",
    "albumMotion",
    "albumSound",
];

// Keep unrelated fields intact, including those unknown to this version.
pub(crate) fn clean_preference_file(path: &std::path::Path) {
    let Ok(bytes) = fs::read(path) else { return };
    let Ok(mut map) = serde_json::from_slice::<serde_json::Map<String, serde_json::Value>>(&bytes)
    else {
        return;
    };
    let size = map.len();
    for key in RETIRED_PREFERENCES {
        map.remove(key);
    }
    if size != map.len() {
        if let Ok(bytes) = serde_json::to_vec_pretty(&map) {
            if let Err(error) = write_atomic(path, &bytes) {
                eprintln!("Unable to remove retired preferences: {error}");
            }
        }
    }
}

pub fn load_settings(app: &AppHandle) -> (AppSettings, bool) {
    let path = config_path(app);
    clean_preference_file(&path);
    clean_preference_file(&path.with_file_name("preference-times.json"));
    if let Some(settings) = read_settings_file(&path) {
        return (normalize_loaded_settings(settings), false);
    }
    match read_settings_file(&path.with_file_name("settings.previous.json")) {
        Some(settings) => (normalize_loaded_settings(settings), true),
        None => {
            let settings = AppSettings {
                onboarding_completed: path.exists()
                    || path.with_file_name("settings.previous.json").exists()
                    || path.with_file_name("usage.json").exists(),
                ..AppSettings::default()
            };
            // Record a fresh install before usage tracking creates its first file.
            if !settings.onboarding_completed {
                if let Err(error) = save_settings(app, &settings) {
                    eprintln!("Unable to initialize settings: {error}");
                }
            }
            (settings, false)
        }
    }
}

fn normalize_profile(value: String) -> String {
    match value.as_str() {
        "walnut" | "thock" => value,
        _ => "cream".into(),
    }
}

pub fn normalize_loaded_settings(mut parsed: AppSettings) -> AppSettings {
    parsed.sound_profile = normalize_profile(parsed.sound_profile);
    parsed.keyboard_volume = parsed.keyboard_volume.clamp(0.0, 1.0);
    parsed.interaction_volume = parsed.interaction_volume.clamp(0.0, 1.0);
    parsed.scale = clamp_scale(parsed.scale);
    parsed.pet_scale = clamp_desk_scale(parsed.pet_scale);
    parsed.theme = normalize_theme(&parsed.theme);
    parsed.update_check_hours = normalize_update_hours(parsed.update_check_hours);
    parsed.opacity = clamp_opacity(parsed.opacity);
    parsed.keyboard_scale = clamp_desk_scale(parsed.keyboard_scale);
    parsed.mouse_scale = clamp_desk_scale(parsed.mouse_scale);
    parsed.mouse_gap = clamp_mouse_gap(parsed.mouse_gap);
    parsed.keyboard_layout = normalize_keyboard_layout(&parsed.keyboard_layout);
    parsed.custom_camera_orbit = parsed.custom_camera_orbit.map(CameraOrbit::normalized);
    parsed.camera_preset = normalize_camera_preset(&parsed.camera_preset);
    parsed.body_variant = normalize_body_variant(&parsed.body_variant);
    parsed.posture = normalize_posture(&parsed.posture);
    parsed.fps_cap = clamp_fps_cap(parsed.fps_cap);
    // Never restore locked click-through across restarts if abnormal state occurred;
    // users can still re-enable it cleanly from the tray.
    parsed.click_through = false;
    parsed
}

fn read_settings_file(path: &std::path::Path) -> Option<AppSettings> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

pub fn write_atomic(path: &std::path::Path, bytes: &[u8]) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create data directory: {e}"))?;
    }
    use std::io::Write;
    use std::sync::atomic::{AtomicU64, Ordering};
    static TEMP_ID: AtomicU64 = AtomicU64::new(0);
    let parent = path.parent().ok_or("Missing data directory")?;
    let (tmp, mut file) = loop {
        let id = TEMP_ID.fetch_add(1, Ordering::Relaxed);
        let tmp = parent.join(format!(".taenggeu-{}-{id}.tmp", std::process::id()));
        match fs::OpenOptions::new().create_new(true).write(true).open(&tmp) {
            Ok(file) => break (tmp, file),
            Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(error.to_string()),
        }
    };
    let result = file.write_all(bytes).and_then(|()| file.sync_all());
    drop(file);
    let result = result.and_then(|()| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result.map_err(|e| format!("replace data file: {e}"))
}

pub fn save_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let path = config_path(app);
    let json = serde_json::to_vec_pretty(settings).map_err(|e| format!("serialize settings: {e}"))?;
    if let Ok(previous) = fs::read(&path) {
        if serde_json::from_slice::<AppSettings>(&previous).is_ok() {
            // Use a distinct temporary file for the previous version.
            let backup = path.with_file_name("settings.previous.json");
            write_atomic(&backup, &previous)?;
        }
    }
    write_atomic(&path, &json)?;
    if let Some(previous) = read_settings_file(&path.with_file_name("settings.previous.json")) {
        crate::sync::account::note_changes(&path, &previous, settings);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn onboarding_migrates_only_missing_flags() {
        let mut fresh = AppSettings::default();
        assert!(!fresh.onboarding_completed && !fresh.onboarding_shown);
        let patch: PreferencesPatch = serde_json::from_str(r#"{"onboardingShown":true}"#).unwrap();
        patch.apply(&mut fresh);
        let restarted: AppSettings = serde_json::from_slice(&serde_json::to_vec(&fresh).unwrap()).unwrap();
        assert!(restarted.onboarding_shown && !restarted.onboarding_completed);
        let beta: AppSettings = serde_json::from_str(r#"{"onboardingCompleted":false}"#).unwrap();
        assert!(beta.onboarding_shown && !beta.onboarding_completed);
        let old: AppSettings = serde_json::from_str(r#"{"scale":1}"#).unwrap();
        assert!(old.onboarding_completed && old.onboarding_shown);
        for completed in [false, true] {
            let settings = AppSettings { onboarding_completed: completed, ..old.clone() };
            let bytes = serde_json::to_vec(&settings).unwrap();
            let restored: AppSettings = serde_json::from_slice(&bytes).unwrap();
            assert_eq!(restored.onboarding_completed, completed);
        }
    }

    #[test]
    fn update_preferences_round_trip_and_normalize() {
        let mut settings: AppSettings = serde_json::from_str("{}").unwrap();
        assert!(settings.auto_update_check);
        assert_eq!(settings.update_check_hours, 6);
        for hours in [0, 1, 6, 24, 99] {
            let patch: PreferencesPatch = serde_json::from_value(serde_json::json!({
                "autoUpdateCheck": false, "updateCheckHours": hours
            })).unwrap();
            patch.apply(&mut settings);
            let saved = serde_json::to_value(&settings).unwrap();
            assert_eq!(saved["autoUpdateCheck"], false);
            assert_eq!(saved["updateCheckHours"], if hours == 99 { 6 } else { hours });
        }
    }

    #[test]
    fn old_settings_receive_appearance_defaults() {
        let settings: AppSettings = serde_json::from_str(
            r#"{"fpsCap":75,"renderMode":"2.5d","mouseGap":1.35,"posture":"sitting"}"#,
        )
        .unwrap();
        assert_eq!(settings.scale, 1.0);
        assert_eq!(settings.opacity, 1.0);
        assert_eq!(settings.pet_scale, 1.0);
        assert_eq!(settings.mouse_gap, 1.35);
        assert_eq!(settings.posture, "sitting");
        assert_eq!(settings.theme, "system");
        assert_eq!(settings.language, "system");
        assert!(!settings.sound_enabled);
        assert_eq!(settings.fps_cap, 75);
        assert_eq!(AppSettings::default().fps_cap, 60);
    }

    #[test]
    fn legacy_settings_require_explicit_audio_opt_in() {
        let mut settings: AppSettings = serde_json::from_str(r#"{"musicHeadphones":true}"#).unwrap();
        assert!(!settings.audio_beat);
        let patch: PreferencesPatch = serde_json::from_str(r#"{"audioBeat":true}"#).unwrap();
        patch.apply(&mut settings);
        assert!(settings.audio_beat && settings.music_headphones);
        assert_eq!(serde_json::to_value(settings).unwrap()["audioBeat"], true);
    }

    #[test]
    fn partial_preferences_normalize_and_preserve_other_settings() {
        let mut settings = AppSettings {
            scale: 0.8,
            sound_enabled: true,
            ..AppSettings::default()
        };
        let patch: PreferencesPatch = serde_json::from_value(serde_json::json!({
            "petScale": 1.6,
            "keyboardScale": 0.5,
            "theme": "dark",
            "soundEnabled": false,
            "alwaysOnTop": false,
            "globalInputEnabled": false,
            "privacyPasswordGuard": false,
            "powerSaveFullscreen": false
        }))
        .unwrap();
        patch.apply(&mut settings);

        assert_eq!(settings.pet_scale, 1.45);
        assert_eq!(settings.scale, 0.8);
        assert_eq!(settings.keyboard_scale, 0.65);
        assert_eq!(settings.theme, "dark");
        assert!(!settings.sound_enabled);
        assert!(!settings.always_on_top);
        assert!(!settings.global_input_enabled);
        assert!(!settings.privacy_password_guard);
        assert!(!settings.power_save_fullscreen);
        assert_eq!(normalize_theme("unknown"), "system");
    }

    #[test]
    fn interaction_preferences_default_and_round_trip() {
        let mut settings: AppSettings = serde_json::from_str(r#"{"fpsCap":75}"#).unwrap();
        let keys = [
            "showMouseClickHints",
            "showKeyBubbles",
            "keyboardHorizontal",
            "positionLocked",
        ];
        let defaults = serde_json::to_value(&settings).unwrap();
        for key in keys {
            assert_eq!(defaults[key], false);
        }

        let patch: PreferencesPatch = serde_json::from_value(serde_json::json!({
            "showMouseClickHints": true,
            "showKeyBubbles": true,
            "keyboardHorizontal": true,
            "positionLocked": true,
        }))
        .unwrap();
        patch.apply(&mut settings);
        let saved = serde_json::to_value(&settings).unwrap();
        for key in keys {
            assert_eq!(saved[key], true);
        }
        let mut restored: AppSettings = serde_json::from_value(saved).unwrap();
        assert_eq!(restored, settings);

        let unlock: PreferencesPatch =
            serde_json::from_value(serde_json::json!({"positionLocked": false})).unwrap();
        unlock.apply(&mut restored);
        assert!(!restored.position_locked);
        assert!(restored.show_mouse_click_hints && restored.show_key_bubbles);
        assert!(restored.keyboard_horizontal);
        assert_eq!(restored.fps_cap, 75);
    }

    #[test]
    fn legacy_greetings_field_in_settings_json_is_ignored() {
        let settings: AppSettings = serde_json::from_str(
            r#"{"greetings":false,"keyboardVolume":0.7,"soundProfile":"thock"}"#,
        )
        .unwrap();
        assert_eq!(settings.keyboard_volume, 0.7);
        assert_eq!(settings.sound_profile, "thock");
    }

    #[test]
    fn language_preferences_round_trip_and_normalize() {
        for (language, expected) in [
            ("system", "system"),
            ("zh-CN", "zh-CN"),
            ("en", "en"),
            ("ko", "ko"),
            ("ja", "ja"),
            ("en-US", "system"),
            ("KO", "system"),
            ("", "system"),
        ] {
            let mut settings: AppSettings = serde_json::from_value(serde_json::json!({
                "language": language, "fpsCap": 75
            }))
            .unwrap();
            assert_eq!(settings.language, expected);
            assert_eq!(
                serde_json::to_value(&settings).unwrap()["language"],
                expected
            );

            let patch: PreferencesPatch = serde_json::from_value(serde_json::json!({
                "language": language
            }))
            .unwrap();
            settings.language = "ja".into();
            patch.apply(&mut settings);
            assert_eq!(settings.language, expected);
            assert_eq!(settings.fps_cap, 75);
            PreferencesPatch::default().apply(&mut settings);
            assert_eq!(settings.language, expected);
        }

        let settings: AppSettings =
            serde_json::from_str(r#"{"language":null,"fpsCap":75}"#).unwrap();
        assert_eq!(settings.language, "system");
        assert_eq!(settings.fps_cap, 75);
    }

    #[test]
    fn appearance_limits_preserve_valid_values() {
        assert_eq!(clamp_scale(0.1), 0.4);
        assert_eq!(clamp_scale(2.0), 1.6);
        assert_eq!(clamp_scale(f64::NAN), 1.0);
        assert_eq!(clamp_opacity(0.0), 0.3);
        assert_eq!(clamp_opacity(1.1), 1.0);
        assert_eq!(clamp_opacity(0.75), 0.75);
        assert_eq!(clamp_opacity(f64::INFINITY), 1.0);
        assert_eq!(clamp_fps_cap(0), 12);
        assert_eq!(clamp_fps_cap(75), 75);
        assert_eq!(clamp_fps_cap(144), 120);
    }

    #[test]
    fn orbit_round_trip_and_preset_reset() {
        let mut settings: AppSettings = serde_json::from_str("{}").unwrap();
        assert_eq!(settings.custom_camera_orbit, None);
        let patch: PreferencesPatch =
            serde_json::from_str(r#"{"customCameraOrbit":{"yaw":-2.5,"pitch":8}}"#).unwrap();
        patch.apply(&mut settings);
        let mut restored: AppSettings =
            serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
        PreferencesPatch::default().apply(&mut restored);
        assert_eq!(
            restored.custom_camera_orbit,
            Some(CameraOrbit {
                yaw: -2.5,
                pitch: 1.45
            })
        );
        PreferencesPatch {
            camera_preset: Some(restored.camera_preset.clone()),
            ..Default::default()
        }
        .apply(&mut restored);
        assert_eq!(restored.custom_camera_orbit, None);
    }

    #[test]
    fn camera_presets_normalize_all_supported_angles() {
        for preset in [
            "classic-desk",
            "front-closeup",
            "front-left",
            "front-right",
            "corner-peek",
            "side-left",
            "side-right",
            "back-view",
            "top-down",
            "low-angle",
        ] {
            assert_eq!(normalize_camera_preset(preset), preset);
        }
        assert_eq!(normalize_camera_preset("unknown-view"), "classic-desk");
    }
}
