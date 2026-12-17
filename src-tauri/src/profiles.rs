use crate::{
    config::{save_settings, AppSettings, WorkshopSlotSelection},
    emit_settings, ensure_settings_window, resize_pet_window, AppState,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use tauri::{AppHandle, Manager, WebviewWindow};

const MAX_PROFILES: usize = 24;

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeskProfile {
    id: u32,
    name: String,
    active_preset: String,
    slots: WorkshopSlotSelection,
    tints: BTreeMap<String, BTreeMap<String, String>>,
    camera_preset: String,
    custom_camera_orbit: Option<crate::config::CameraOrbit>,
    keyboard_layout: String,
    posture: String,
    scale: f64,
    pet_scale: f64,
    keyboard_scale: f64,
    mouse_scale: f64,
    mouse_gap: f64,
    opacity: f64,
}

impl DeskProfile {
    fn capture(id: u32, name: String, settings: &AppSettings) -> Self {
        Self {
            id,
            name,
            active_preset: settings.active_preset.clone(),
            slots: settings.slots.clone(),
            tints: settings.tints.clone(),
            custom_camera_orbit: settings.custom_camera_orbit,
            camera_preset: settings.camera_preset.clone(),
            keyboard_layout: settings.keyboard_layout.clone(),
            posture: settings.posture.clone(),
            scale: settings.scale,
            pet_scale: settings.pet_scale,
            keyboard_scale: settings.keyboard_scale,
            mouse_scale: settings.mouse_scale,
            mouse_gap: settings.mouse_gap,
            opacity: settings.opacity,
        }
    }

    fn apply(&self, settings: &mut AppSettings) {
        settings.active_preset = self.active_preset.clone();
        settings.slots = self.slots.clone();
        settings.tints = self.tints.clone();
        settings.custom_camera_orbit = self.custom_camera_orbit;
        settings.camera_preset = self.camera_preset.clone();
        settings.keyboard_layout = self.keyboard_layout.clone();
        settings.posture = self.posture.clone();
        settings.scale = self.scale;
        settings.pet_scale = self.pet_scale;
        settings.keyboard_scale = self.keyboard_scale;
        settings.mouse_scale = self.mouse_scale;
        settings.mouse_gap = self.mouse_gap;
        settings.opacity = self.opacity;
    }
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum DeskProfileAction {
    Save { name: String },
    Apply { id: u32 },
    Delete { id: u32 },
}

#[tauri::command]
pub fn manage_desk_profile(
    app: AppHandle,
    window: WebviewWindow,
    action: DeskProfileAction,
) -> Result<AppSettings, String> {
    ensure_settings_window(&window)?;
    let state = app.state::<AppState>();
    let mut settings = state.settings.lock().map_err(|e| e.to_string())?;
    let mut next = settings.clone();
    match action {
        DeskProfileAction::Save { name } => {
            let name = name.trim();
            if name.is_empty() || name.chars().count() > 40 || name.chars().any(char::is_control) {
                return Err("invalid_name".into());
            }
            if next
                .desk_profiles
                .iter()
                .any(|profile| profile.name.to_lowercase() == name.to_lowercase())
            {
                return Err("duplicate_name".into());
            }
            if next.desk_profiles.len() >= MAX_PROFILES {
                return Err("profile_limit".into());
            }
            let id = next
                .desk_profiles
                .iter()
                .map(|profile| profile.id)
                .max()
                .unwrap_or_default()
                .checked_add(1)
                .ok_or("profile_limit")?;
            let profile = DeskProfile::capture(id, name.to_owned(), &next);
            next.desk_profiles.push(profile);
        }
        DeskProfileAction::Apply { id } => {
            let profile = next
                .desk_profiles
                .iter()
                .find(|profile| profile.id == id)
                .cloned()
                .ok_or("profile_missing")?;
            profile.apply(&mut next);
            next = crate::config::normalize_loaded_settings(next);
            next.click_through = settings.click_through;
        }
        DeskProfileAction::Delete { id } => {
            next.desk_profiles.retain(|profile| profile.id != id);
        }
    }
    save_settings(&app, &next)?;
    let previous = std::mem::replace(&mut *settings, next.clone());
    drop(settings);
    if previous.scale != next.scale || previous.keyboard_layout != next.keyboard_layout {
        resize_pet_window(&app, &previous, &next);
    }
    emit_settings(&app, &next);
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applies_only_captured_desktop_appearance() {
        let original = AppSettings {
            mouse_gap: 1.4,
            camera_preset: "back-view".into(),
            ..AppSettings::default()
        };
        let profile = DeskProfile::capture(1, "Work".into(), &original);
        let mut target = AppSettings {
            music_headphones: true,
            language: "en".into(),
            click_through: true,
            ..AppSettings::default()
        };
        profile.apply(&mut target);
        assert_eq!(target.mouse_gap, 1.4);
        assert_eq!(target.camera_preset, "back-view");
        assert!(target.music_headphones && target.click_through);
        assert_eq!(target.language, "en");
    }
}
