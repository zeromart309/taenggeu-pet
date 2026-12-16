use std::fs::{File, OpenOptions};
use std::io::Write;
use std::sync::{Mutex, OnceLock};

use chrono::Local;
use serde_json::{json, Value};

const LOG_PATH: &str = "/tmp/taenggeu-drag-debug.log";

static ENABLED: OnceLock<bool> = OnceLock::new();
static LOG_FILE: Mutex<Option<File>> = Mutex::new(None);

pub fn is_enabled() -> bool {
    *ENABLED.get_or_init(|| {
        if cfg!(debug_assertions) {
            return true;
        }
        std::env::var("TAENGGEU_DEBUG_DRAG")
            .map(|value| {
                let trimmed = value.trim();
                trimmed == "1" || trimmed.eq_ignore_ascii_case("true")
            })
            .unwrap_or(false)
    })
}

pub fn log_event(source: &str, event: &str, detail: &Value) {
    if !is_enabled() {
        return;
    }
    let timestamp = Local::now().format("%Y-%m-%dT%H:%M:%S%.3f");
    let line = format!("[{timestamp}] [{source}] {event} {detail}");
    eprintln!("{line}");

    if let Ok(mut guard) = LOG_FILE.lock() {
        if guard.is_none() {
            *guard = OpenOptions::new()
                .create(true)
                .append(true)
                .open(LOG_PATH)
                .ok();
        }
        if let Some(file) = guard.as_mut() {
            let _ = writeln!(file, "{line}");
            let _ = file.flush();
        }
    }
}

#[tauri::command]
pub fn is_drag_debug_enabled() -> bool {
    is_enabled()
}

#[tauri::command]
pub fn debug_log_drag(event: String, detail: Option<Value>) {
    if !is_enabled() {
        return;
    }
    let payload = detail.unwrap_or_else(|| json!({}));
    log_event("frontend", &event, &payload);
}
