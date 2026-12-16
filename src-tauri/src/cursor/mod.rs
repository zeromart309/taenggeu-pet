#[cfg(any(target_os = "macos", test))]
pub mod cape_export;
pub mod diagnostics;
#[cfg(target_os = "macos")]
pub mod macos_overlay;
#[cfg(any(windows, test))]
mod snapshot;
#[cfg(windows)]
pub mod win_cursors;
#[cfg(any(windows, test))]
pub mod win_encoder;

use crate::config::AppSettings;
use serde::Deserialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
#[cfg(target_os = "macos")]
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CursorRgbaFrame {
    pub width: u16,
    pub height: u16,
    pub hotspot_x: u16,
    pub hotspot_y: u16,
    pub rgba: Vec<u8>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BakedCursorPack {
    pub signature: String,
    #[cfg(any(target_os = "macos", test))]
    pub name: String,
    #[cfg(any(target_os = "macos", test))]
    pub size: u32,
    #[cfg(target_os = "macos")]
    #[serde(default)]
    pub companion_frames: std::collections::HashMap<CompanionMood, Vec<Vec<u8>>>,
    #[cfg(windows)]
    #[serde(default)]
    pub extra_role_frames: std::collections::BTreeMap<String, Vec<CursorRgbaFrame>>,
    pub arrow_frames: Vec<CursorRgbaFrame>,
    pub hand_frames: Vec<CursorRgbaFrame>,
    pub wait_frames: Vec<CursorRgbaFrame>,
    #[serde(default)]
    pub app_starting_frames: Vec<CursorRgbaFrame>,
    #[serde(default)]
    pub text_frames: Vec<CursorRgbaFrame>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "camelCase")]
#[cfg(target_os = "macos")]
pub enum CompanionMood {
    Idle,
    Pressed,
    Dragging,
    Typing,
    Sleep,
}

static CURSOR_ENABLED: AtomicBool = AtomicBool::new(false);
static PRIVACY_HIDDEN: AtomicBool = AtomicBool::new(false);
static FULLSCREEN_HIDDEN: AtomicBool = AtomicBool::new(false);
static PET_PAUSED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
fn typing_until_store() -> &'static Mutex<Option<Instant>> {
    static STORE: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(None))
}

fn last_signature_store() -> &'static Mutex<String> {
    static STORE: OnceLock<Mutex<String>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(String::new()))
}

pub fn init(app: &AppHandle, initial_settings: &AppSettings) {
    CURSOR_ENABLED.store(initial_settings.cursor_enabled, Ordering::SeqCst);

    #[cfg(target_os = "macos")]
    macos_overlay::start(app.clone());

    #[cfg(windows)]
    diagnostics::record(app, "cursor.startup");
    #[cfg(windows)]
    if win_cursors::has_pending_backup(app) {
        diagnostics::record(app, "restore.trigger=startup");
        if let Err(error) = win_cursors::restore_cursors(app) {
            eprintln!("Restore cursor backup on startup: {error}");
        }
    }
}

pub fn set_enabled(app: &AppHandle, enabled: bool) -> Result<(), String> {
    CURSOR_ENABLED.store(enabled, Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    macos_overlay::sync_visibility(app);
    if !enabled {
        if let Ok(mut sig) = last_signature_store().lock() {
            sig.clear();
        }
        #[cfg(windows)]
        if win_cursors::has_pending_backup(app) {
            diagnostics::record(app, "restore.trigger=disable");
            win_cursors::restore_cursors(app)?;
        }
    }
    let _ = app;
    Ok(())
}

pub(crate) fn effects_suppressed() -> bool {
    PRIVACY_HIDDEN.load(Ordering::SeqCst) || FULLSCREEN_HIDDEN.load(Ordering::SeqCst)
}

pub fn set_privacy_hidden(app: &AppHandle, hidden: bool) {
    PRIVACY_HIDDEN.store(hidden, Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    macos_overlay::sync_visibility(app);
    let _ = app;
}

pub fn set_fullscreen_hidden(app: &AppHandle, hidden: bool) {
    FULLSCREEN_HIDDEN.store(hidden, Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    macos_overlay::sync_visibility(app);
    let _ = app;
}

pub fn set_paused(app: &AppHandle, paused: bool) {
    PET_PAUSED.store(paused, Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    macos_overlay::sync_visibility(app);
    let _ = app;
}

#[cfg(target_os = "macos")]
pub fn overlay_should_be_visible() -> bool {
    CURSOR_ENABLED.load(Ordering::Relaxed)
        && !PRIVACY_HIDDEN.load(Ordering::Relaxed)
        && !FULLSCREEN_HIDDEN.load(Ordering::Relaxed)
        && !PET_PAUSED.load(Ordering::Relaxed)
}

#[cfg(target_os = "macos")]
pub fn notify_key_down() {
    if !overlay_should_be_visible() {
        return;
    }
    if let Ok(mut guard) = typing_until_store().lock() {
        *guard = Some(Instant::now() + Duration::from_millis(420));
    }
}

#[cfg(target_os = "macos")]
pub fn current_mood() -> CompanionMood {
    if objc2_app_kit::NSEvent::pressedMouseButtons() & 0b11 != 0 {
        return CompanionMood::Pressed;
    }
    if let Ok(guard) = typing_until_store().lock() {
        if guard.is_some_and(|until| Instant::now() < until) {
            return CompanionMood::Typing;
        }
    }
    CompanionMood::Idle
}

pub fn on_app_exit(app: &AppHandle) {
    CURSOR_ENABLED.store(false, Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    macos_overlay::sync_visibility(app);
    #[cfg(windows)]
    {
        let should_restore = app
            .try_state::<crate::AppState>()
            .and_then(|s| s.settings.lock().ok().map(|cfg| cfg.cursor_restore_on_quit))
            .unwrap_or(true);
        if should_restore
            && win_cursors::owns_cursor_session()
            && win_cursors::has_pending_backup(app)
        {
            diagnostics::record(app, "restore.trigger=exit");
            let _ = win_cursors::restore_cursors(app);
        }
    }
    let _ = app;
}

#[tauri::command]
pub fn apply_cursor_pack(app: AppHandle, pack: BakedCursorPack) -> Result<(), String> {
    let state = app.state::<crate::AppState>();
    let settings = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?;
    if !settings.cursor_enabled {
        return Ok(());
    }

    let mut signature = last_signature_store()
        .lock()
        .map_err(|_| "cursor lock poisoned")?;
    if *signature == pack.signature {
        return Ok(());
    }
    signature.clear();

    #[cfg(target_os = "macos")]
    macos_overlay::apply_pack(&app, &pack)?;

    #[cfg(windows)]
    if let Err(error) = win_cursors::apply_pack(&app, &pack, settings.cursor_keep_text_beam) {
        use tauri::Emitter;
        let _ = app.emit("taeng-cursor-error", &error);
        return Err(error);
    }

    #[cfg(windows)]
    {
        use tauri::Emitter;
        let _ = app.emit("taeng-cursor-applied", ());
    }
    *signature = pack.signature;

    Ok(())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum CursorFrontendStage {
    Platform,
    Bake,
    Apply,
}

#[tauri::command]
pub fn record_cursor_frontend_failure(app: AppHandle, stage: CursorFrontendStage) {
    #[cfg(windows)]
    diagnostics::record(
        &app,
        match stage {
            CursorFrontendStage::Platform => "frontend.failed stage=platform",
            CursorFrontendStage::Bake => "frontend.failed stage=bake",
            CursorFrontendStage::Apply => "frontend.failed stage=apply-ipc",
        },
    );
    let _ = (app, stage);
}

#[tauri::command]
pub fn restore_system_cursors(app: AppHandle) -> Result<(), String> {
    crate::apply_preferences(
        &app,
        crate::config::PreferencesPatch {
            cursor_enabled: Some(false),
            ..Default::default()
        },
    )?;
    Ok(())
}

#[cfg(target_os = "macos")]
#[tauri::command]
pub fn export_macos_cape(app: AppHandle, pack: BakedCursorPack) -> Result<String, String> {
    use std::fs::{self, OpenOptions};
    use std::io::{ErrorKind, Write};

    let bytes = cape_export::build_cape_bytes(&pack)?;
    let directory = app
        .path()
        .download_dir()
        .map_err(|error| error.to_string())?;
    for index in 1..=1000 {
        let filename = if index == 1 {
            "Taenggeu.cape".to_string()
        } else {
            format!("Taenggeu ({index}).cape")
        };
        let path = directory.join(&filename);
        let mut file = match OpenOptions::new().write(true).create_new(true).open(&path) {
            Ok(file) => file,
            Err(error) if error.kind() == ErrorKind::AlreadyExists => continue,
            Err(error) => return Err(format!("create cape: {error}")),
        };
        if let Err(error) = file.write_all(&bytes) {
            drop(file);
            let _ = fs::remove_file(path);
            return Err(format!("write cape: {error}"));
        }
        return Ok(filename);
    }
    Err("could not allocate a cape filename".into())
}
