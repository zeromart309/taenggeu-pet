// Only compiled by the isolated debug launcher. Never import or union another owner's history.
use super::*;
use crate::{
    config::{save_settings, write_atomic, AppSettings},
    AppState,
};
use std::path::Path;

fn valid(id: &str) -> bool {
    id == "guest" || (id.len() == 12 && id.bytes().all(|c| c.is_ascii_hexdigit()))
}
pub(super) fn owner(file: &Path) -> String {
    fs::read_to_string(file.with_file_name("identity"))
        .ok()
        .filter(|s| valid(s))
        .unwrap_or_else(|| "guest".into())
}
pub(super) fn path(file: &Path, id: &str) -> PathBuf {
    file.with_file_name(format!("usage-{id}.json"))
}
impl Usage {
    pub(crate) fn guest(&self) -> bool {
        *self.owner.lock().unwrap() == "guest"
    }
}
fn read<T: serde::de::DeserializeOwned>(file: PathBuf, default: T) -> Result<T, String> {
    match fs::read(file) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(default),
        Err(e) => Err(e.to_string()),
    }
}
#[tauri::command]
pub fn passport_partition(
    window: tauri::WebviewWindow,
    id: String,
    usage: State<'_, Usage>,
    state: State<'_, AppState>,
    rewards: BTreeMap<String, i64>,
    preferences: Option<serde_json::Value>,
    details: Option<serde_json::Value>,
    share: bool,
) -> Result<serde_json::Value, String> {
    if !matches!(window.label(), "main" | "settings") || !valid(&id) {
        return Err("Invalid partition".into());
    }
    let app = window.app_handle();
    let mut settings = state.settings.lock().unwrap();
    let mut r = usage.recorder.lock().unwrap();
    let mut current = usage.owner.lock().unwrap();
    let file = |name: &str| usage.file.with_file_name(format!("look-{name}.json"));
    let encode = |v: &serde_json::Value| serde_json::to_vec(v).map_err(|e| e.to_string());
    let switching = *current != id;
    let mut next = settings.clone();
    let mut history = r.history.clone();
    if switching {
        Usage::sample(&mut r);
        record_achievements(&mut r);
        write_atomic(
            &path(&usage.file, &current),
            &encode(&serde_json::json!(r.history))?,
        )?;
        write_atomic(&file(&current), &encode(&serde_json::json!(*settings))?)?;
        history = read(
            path(&usage.file, &id),
            History {
                enabled: true,
                ..Default::default()
            },
        )?;
        next = read(file(&id), AppSettings::default())?;
    }
    let portable = [
        "activePreset",
        "slots",
        "posture",
        "mouseTheme",
        "keyboardLayout",
        "soundProfile",
        "keyboardVolume",
        "interactionVolume",
        "showKeyBubbles",
    ];
    if let Some(values) = preferences {
        let mut obj = serde_json::json!(next);
        for key in portable {
            if let Some(v) = values.get(key) {
                obj[key] = v.clone();
            }
        }
        next = crate::config::normalize_loaded_settings(
            serde_json::from_value(obj).map_err(|e| e.to_string())?,
        );
    }
    macro_rules! keep { ($($field:ident),*)=>{$(next.$field=settings.$field.clone();)*} }
    keep!(
        x,
        y,
        display_id,
        scale,
        pet_scale,
        language,
        theme,
        onboarding_completed,
        onboarding_shown,
        global_input_enabled,
        privacy_password_guard,
        click_through,
        skin_directory,
        always_on_top
    );
    if let Some(days) = details {
        history.peer_days = serde_json::from_value(days).map_err(|e| e.to_string())?;
    }
    if id != "guest" {
        for (k, v) in rewards {
            history.collection.entry(k).or_insert(v);
        }
    }
    let changed = next != *settings;
    if switching
        || history.collection != r.history.collection
        || history.peer_days != r.history.peer_days
    {
        write_atomic(
            &path(&usage.file, &id),
            &encode(&serde_json::json!(history))?,
        )?;
    }
    if changed {
        save_settings(app, &next)?;
    }
    if switching {
        if let Err(err) = write_atomic(&usage.file.with_file_name("identity"), id.as_bytes()) {
            save_settings(app, &settings)?;
            return Err(err);
        }
        *current = id;
        r.last_tick = Instant::now();
        r.last_wall = SystemTime::now();
        r.celebrations.clear();
        r.dirty = false;
    }
    r.history = history;
    *settings = next.clone();
    let mut prefs = serde_json::json!({});
    let all = serde_json::json!(next);
    for key in portable {
        prefs[key] = all[key].clone();
    }
    let result = serde_json::json!({"rewards":r.history.collection,"preferences":prefs,"details":share.then_some(&r.history.days)});
    drop(current);
    drop(r);
    drop(settings);
    if changed || switching {
        crate::emit_settings(app, &next);
    }
    Ok(result)
}
