#![cfg_attr(not(any(windows, test)), allow(dead_code, unused_imports))]

use std::fs::{self, OpenOptions};
#[cfg(windows)]
use std::io::ErrorKind;
use std::io::Write;
use std::path::Path;
#[cfg(any(windows, target_os = "macos"))]
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
#[cfg(any(windows, target_os = "macos"))]
use tauri::{AppHandle, Manager};

const LIMIT: u64 = 128 * 1024;
const CURRENT: &str = "cursor.log";
const PREVIOUS: &str = "cursor.previous.log";
#[cfg(any(windows, target_os = "macos"))]
static LOG_LOCK: Mutex<()> = Mutex::new(());

fn timestamp_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

// Callers pass fixed stage names, role identifiers and numeric error codes only.
#[cfg(any(windows, target_os = "macos"))]
pub(super) fn record(app: &AppHandle, event: &str) {
    let Ok(_guard) = LOG_LOCK.lock() else { return };
    let Ok(directory) = app.path().app_log_dir() else {
        return;
    };
    let line = format!(
        "{} version={} {event}\n",
        timestamp_ms(),
        app.package_info().version
    );
    let _ = append(&directory, &line);
}

pub(crate) fn record_update(app: &tauri::AppHandle, event: &str) {
    #[cfg(any(windows, target_os = "macos"))]
    record(app, &format!("update.{event}"));
    let _ = (app, event);
}

fn append(directory: &Path, line: &str) -> std::io::Result<()> {
    fs::create_dir_all(directory)?;
    let path = directory.join(CURRENT);
    if fs::metadata(&path).is_ok_and(|meta| meta.len() + line.len() as u64 > LIMIT) {
        fs::rename(&path, directory.join(PREVIOUS))?;
    }
    OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)?
        .write_all(line.as_bytes())
}

#[cfg(windows)]
#[tauri::command]
pub fn export_cursor_diagnostics(app: AppHandle) -> Result<String, String> {
    let _guard = LOG_LOCK.lock().map_err(|_| "diagnostics unavailable")?;
    let directory = app
        .path()
        .app_log_dir()
        .map_err(|_| "diagnostics directory unavailable")?;
    let downloads = app
        .path()
        .download_dir()
        .map_err(|_| "downloads directory unavailable")?;
    let mut output = format!(
        "TaenggeuPet cursor diagnostics · {}\n",
        app.package_info().version
    )
    .into_bytes();
    for name in [PREVIOUS, CURRENT] {
        match fs::read(directory.join(name)) {
            Ok(bytes) => output.extend(bytes),
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            Err(_) => return Err("read cursor diagnostics failed".into()),
        }
    }
    let name = format!("TaenggeuPet-cursor-{}.log", timestamp_ms());
    let path = downloads.join(&name);
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&path)
        .map_err(|_| "create cursor diagnostics export failed")?;
    if file.write_all(&output).is_err() {
        drop(file);
        let _ = fs::remove_file(path);
        return Err("write cursor diagnostics export failed".into());
    }
    Ok(name)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rotates_at_the_size_limit() {
        let dir = std::env::temp_dir().join(format!(
            "taeng-cursor-log-{}-{}",
            std::process::id(),
            timestamp_ms()
        ));
        append(&dir, &"a".repeat(LIMIT as usize)).unwrap();
        append(&dir, "next\n").unwrap();
        assert_eq!(fs::metadata(dir.join(PREVIOUS)).unwrap().len(), LIMIT);
        assert_eq!(fs::read_to_string(dir.join(CURRENT)).unwrap(), "next\n");
        fs::remove_dir_all(dir).unwrap();
    }
}
