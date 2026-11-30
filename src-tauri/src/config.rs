use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub x: Option<i32>,
    pub y: Option<i32>,
    pub display_id: Option<String>,
    pub scale: f64,
    pub keyboard_scale: f64,
    pub mouse_scale: f64,
    pub always_on_top: bool,
    pub click_through: bool,
    pub global_input_enabled: bool,
    pub privacy_password_guard: bool,
    pub power_save_fullscreen: bool,
    pub keyboard_layout: String,
    pub render_mode: String,
    pub camera_preset: String,
    pub body_variant: String,
    pub posture: String,
    pub active_preset: String,
    pub slots: WorkshopSlotSelection,
    pub tints: BTreeMap<String, BTreeMap<String, String>>,
    pub fps_cap: u32,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            x: None,
            y: None,
            display_id: None,
            scale: 1.0,
            keyboard_scale: 1.0,
            mouse_scale: 1.0,
            always_on_top: true,
            click_through: false,
            global_input_enabled: true,
            privacy_password_guard: true,
            power_save_fullscreen: true,
            keyboard_layout: "65".to_string(),
            render_mode: "2.5d".to_string(),
            camera_preset: "classic-desk".to_string(),
            body_variant: "regular".to_string(),
            posture: "standing".to_string(),
            active_preset: "classic-fresh-taenggeu".to_string(),
            slots: WorkshopSlotSelection::default(),
            tints: BTreeMap::new(),
            fps_cap: 60,
        }
    }
}

pub fn normalize_keyboard_layout(raw: &str) -> String {
    match raw {
        "65" | "75" | "108" => raw.to_string(),
        _ => "65".to_string(),
    }
}

pub fn normalize_render_mode(raw: &str) -> String {
    match raw {
        "3d" => "3d".to_string(),
        _ => "2.5d".to_string(),
    }
}

pub fn normalize_camera_preset(raw: &str) -> String {
    match raw {
        "classic-desk" | "front-closeup" | "top-down" | "corner-peek" => raw.to_string(),
        _ => "classic-desk".to_string(),
    }
}

pub fn normalize_body_variant(_raw: &str) -> String {
    "regular".to_string()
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

pub fn load_settings(app: &AppHandle) -> AppSettings {
    let path = config_path(app);
    let Ok(raw) = fs::read_to_string(&path) else {
        return AppSettings::default();
    };
    let Ok(mut parsed) = serde_json::from_str::<AppSettings>(&raw) else {
        return AppSettings::default();
    };
    parsed.scale = parsed.scale.clamp(0.4, 1.6);
    parsed.keyboard_scale = clamp_desk_scale(parsed.keyboard_scale);
    parsed.mouse_scale = clamp_desk_scale(parsed.mouse_scale);
    parsed.keyboard_layout = normalize_keyboard_layout(&parsed.keyboard_layout);
    parsed.render_mode = normalize_render_mode(&parsed.render_mode);
    parsed.camera_preset = normalize_camera_preset(&parsed.camera_preset);
    parsed.body_variant = normalize_body_variant(&parsed.body_variant);
    parsed.posture = normalize_posture(&parsed.posture);
    parsed.fps_cap = if parsed.fps_cap <= 30 { 30 } else { 60 };
    // Never restore locked click-through across restarts if abnormal state occurred;
    // users can still re-enable it cleanly from the tray.
    parsed.click_through = false;
    parsed
}

pub fn save_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let path = config_path(app);
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create config dir failed: {e}"))?;
    }
    let json =
        serde_json::to_string_pretty(settings).map_err(|e| format!("serialize settings: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("write temp settings: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("atomic rename settings: {e}"))?;
    Ok(())
}
