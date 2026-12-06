use serde_json::Value;
use std::{fs, path::PathBuf, sync::Mutex};
use tauri::{AppHandle, State, WebviewWindow};

#[derive(Default)]
pub struct WorkshopData(pub(super) Mutex<()>);

const MAX_BYTES: usize = 2 * 1024 * 1024;

fn path(app: &AppHandle, window: &WebviewWindow, kind: &str) -> Result<PathBuf, String> {
    if window.label() != "workshop" {
        return Err("Workshop data is only available in the workshop window".into());
    }
    let name = match kind {
        "presets" => "workshop-presets.json",
        "draft" => "workshop-draft.json",
        _ => return Err("Unknown workshop data type".into()),
    };
    Ok(crate::config::config_dir(app).join(name))
}

#[tauri::command]
pub fn read_workshop_data(
    app: AppHandle,
    window: WebviewWindow,
    data: State<'_, WorkshopData>,
    kind: String,
) -> Result<Option<Value>, String> {
    let _guard = data.0.lock().map_err(|e| e.to_string())?;
    let path = path(&app, &window, &kind)?;
    let metadata = match fs::metadata(&path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    if metadata.len() > MAX_BYTES as u64 {
        return Err("Workshop data is too large".into());
    }
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    serde_json::from_slice(&bytes).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn write_workshop_data(
    app: AppHandle,
    window: WebviewWindow,
    data: State<'_, WorkshopData>,
    kind: String,
    value: Value,
) -> Result<(), String> {
    let _guard = data.0.lock().map_err(|e| e.to_string())?;
    let file = path(&app, &window, &kind)?;
    if (kind == "presets" && !value.is_array())
        || (kind == "draft" && !value.is_null() && !value.is_object())
    {
        return Err("Invalid workshop data".into());
    }
    let bytes = serde_json::to_vec(&value).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_BYTES {
        return Err("Workshop data is too large".into());
    }
    crate::config::write_atomic(&file, &bytes)
}
