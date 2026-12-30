mod achievements;
mod appearance;
mod config;
mod cursor;
mod drag_debug;
mod render_status;
mod guards;
mod input;
mod locale;
#[cfg(target_os = "macos")]
mod macos_menu;
mod pet_drag;
mod pet_size;
mod pet_hit;
mod platform;
mod sync;
mod tray;
mod updater;
mod usage;
#[cfg(all(feature = "passport-lab", not(debug_assertions)))]
compile_error!("The passport lab is debug-only");
#[cfg(any(windows, test))]
mod windows_instance;
#[cfg(any(windows, test))]
mod windows_storage;
mod win_autostart;
mod windows_elevation;
mod workshop;

use config::{
    load_settings, normalize_body_variant, save_settings, AppSettings, PreferencesPatch,
    WorkshopSlotSelection,
};
use input::permission::PermissionStatus;
use locale::{current_locale, DesktopLabels};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Size, State, Theme, WebviewUrl,
    WebviewWindowBuilder,
};
use workshop::InstalledWorkshopPack;
use tauri_plugin_dialog::DialogExt;

pub struct AppState {
    pub settings: Arc<Mutex<AppSettings>>,
    pub paused: Arc<AtomicBool>,
    fullscreen_hidden: AtomicBool,
    power_save: AtomicBool,
    settings_window: Mutex<()>,
    settings_recovered: AtomicBool,
    tray_update_requested: AtomicBool,
}

#[tauri::command]
fn finish_pet(window: tauri::WebviewWindow, restart: bool) -> Result<(), String> {
    if window.label() != "main" {
        return Err("Main window only".into());
    }
    finish_app(window.app_handle(), restart)
}

fn finish_app(app: &AppHandle, restart: bool) -> Result<(), String> {
    // Settings are committed synchronously by their writers. Flush pending usage
    // without overwriting a freshly restored backup or a concurrent settings patch.
    app.state::<usage::Usage>().flush()?;
    static CLOSING: AtomicBool = AtomicBool::new(false);
    if CLOSING.swap(true, Ordering::AcqRel) {
        return Ok(());
    }
    if restart {
        #[cfg(windows)]
        {
            // Tauri replays argv, including one-shot elevation handoff tokens.
            // Start this exact portable executable with a clean command line.
            let result = std::env::current_exe().and_then(|exe| {
                std::process::Command::new(exe)
                    .arg(windows_instance::RESTART_FLAG)
                    .spawn()
            });
            if let Err(error) = result {
                CLOSING.store(false, Ordering::Release);
                return Err(error.to_string());
            }
        }
        #[cfg(not(windows))]
        {
            app.request_restart();
            return Ok(());
        }
    }
    app.exit(0);
    Ok(())
}

#[tauri::command]
fn reminders_muted(state: State<'_, AppState>) -> bool {
    state.paused.load(Ordering::SeqCst)
        || state.fullscreen_hidden.load(Ordering::SeqCst)
        || cursor::guards_active()
}

fn sync_native_language(app: &AppHandle) {
    let locale = current_locale(app);
    let labels = DesktopLabels::for_locale(locale);
    for (id, title) in [
        ("main", labels.brand),
        ("settings", labels.settings_title),
        ("workshop", labels.workshop_title),
    ] {
        if let Some(window) = app.get_webview_window(id) {
            let _ = window.set_title(title);
        }
    }
    tray::sync_tray_language(app, &labels);
    #[cfg(target_os = "macos")]
    if let Ok(menu) = macos_menu::localized_menu(app, locale, labels.brand) {
        let _ = app.set_menu(menu);
    }
}

fn emit_settings(app: &AppHandle, settings: &AppSettings) {
    let _ = app.emit("taeng-settings", app.state::<usage::Usage>().visible(settings));
}

#[tauri::command]
fn get_settings(usage: State<'_, usage::Usage>, state: State<'_, AppState>) -> AppSettings {
    state
        .settings
        .lock()
        .map(|s| usage.visible(&s))
        .unwrap_or_else(|_| AppSettings::default())
}

#[tauri::command]
fn settings_recovered(window: tauri::WebviewWindow, state: State<'_, AppState>) -> Result<bool, String> {
    ensure_settings_window(&window)?;
    Ok(state.settings_recovered.swap(false, Ordering::Relaxed))
}

#[tauri::command]
fn update_preferences(app: AppHandle, patch: PreferencesPatch) -> Result<AppSettings, String> {
    #[cfg(feature = "passport-lab")]
    if app.state::<usage::Usage>().guest()
        && (patch.cursor_enabled.is_some()
            || patch.cursor_preset_id.is_some()
            || patch.cursor_skin_mode.is_some()
            || patch.cursor_size.is_some()
            || patch.audio_beat.is_some()
            || patch.music_headphones.is_some()
            || patch.keyboard_layout.is_some()
            || patch.keyboard_horizontal.is_some())
    {
        return Err("Passport required".into());
    }
    let edits = [
        ("clickThrough", patch.click_through),
        ("cursorEnabled", patch.cursor_enabled),
        ("musicHeadphones", patch.music_headphones),
        ("audioBeat", patch.audio_beat),
    ];
    let saved = apply_preferences(&app, patch)?;
    sync::record_intents(&app, &edits)?;
    Ok(app.state::<usage::Usage>().visible(&saved))
}

fn apply_preferences(app: &AppHandle, patch: PreferencesPatch) -> Result<AppSettings, String> {
    let state = app.state::<AppState>();
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?;
    let mut snapshot = guard.clone();
    if !cursor::AVAILABLE && patch.cursor_enabled == Some(true) {
        return Err("Cursor feature unavailable".into());
    }
    let retry_cursor_restore = patch.cursor_enabled == Some(false);
    patch.apply(&mut snapshot);
    if snapshot == *guard {
        if retry_cursor_restore {
            cursor::set_enabled(app, false)?;
        }
        return Ok(snapshot);
    }
    save_settings(app, &snapshot)?;
    let previous = std::mem::replace(&mut *guard, snapshot.clone());
    let cursor_result = if snapshot.cursor_enabled != previous.cursor_enabled {
        cursor::set_enabled(app, snapshot.cursor_enabled)
    } else {
        Ok(())
    };
    drop(guard);

    if previous.auto_update_check != snapshot.auto_update_check
        || previous.update_check_hours != snapshot.update_check_hours
    {
        if let Some(timer) = app.try_state::<updater::UpdateTimer>() {
            timer.0.unpark();
        }
    }
    if previous.audio_beat && !snapshot.audio_beat {
        app.state::<guards::audio_beat::Monitor>().disable();
    }
    resize_pet_window(app, &previous, &snapshot);
    if snapshot.theme != previous.theme {
        app.set_theme(preferred_theme(&snapshot.theme));
    }
    if snapshot.language != previous.language {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || sync_native_language(&handle));
    }
    if snapshot.always_on_top != previous.always_on_top {
        if let Some(win) = app.get_webview_window("main") {
            #[cfg(target_os = "macos")]
            platform::macos_window::set_always_on_top(&win, snapshot.always_on_top);
            #[cfg(not(target_os = "macos"))]
            let _ = win.set_always_on_top(snapshot.always_on_top);
        }
    }
    if snapshot.click_through != previous.click_through {
        sync_click_through(app);
    }
    if snapshot.global_input_enabled != previous.global_input_enabled {
        input::input_hook::set_global_input_enabled(snapshot.global_input_enabled);
        let status = input::permission::probe_permission_status();
        let _ = app.emit("taeng-permission-status", &status);
    }
    // The privacy and fullscreen watchers read the committed settings on each poll.
    emit_settings(app, &snapshot);
    cursor_result?;
    Ok(snapshot)
}

fn resize_pet_window(app: &AppHandle, previous: &AppSettings, settings: &AppSettings) {
    let (width, height) = platform::window_dimensions(&settings.keyboard_layout, settings.scale);
    if (width, height) != platform::window_dimensions(&previous.keyboard_layout, previous.scale) {
        if let Some(win) = app.get_webview_window("main") {
            let _ = win.set_size(Size::Logical(LogicalSize { width, height }));
        }
    }
}

#[tauri::command]
fn update_appearance(
    app: AppHandle,
    state: State<'_, AppState>,
    active_preset: String,
    body_variant: String,
    posture: Option<String>,
    slots: WorkshopSlotSelection,
    wear_slot: Option<String>,
    mouse_theme: Option<String>,
    keyboard_layout: Option<String>,
    camera_preset: Option<String>,
    keyboard_scale: Option<f64>,
    mouse_scale: Option<f64>,
    scale: Option<f64>,
    opacity: Option<f64>,
    fps_cap: Option<u32>,
) -> Result<AppSettings, String> {
    #[cfg(feature = "passport-lab")]
    if app.state::<usage::Usage>().guest() {
        return Err("Passport required".into());
    }
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?;
    let mut snapshot = guard.clone();
    let usage = app.state::<usage::Usage>();
    let current = usage.visible(&snapshot);
    snapshot = current.clone();
    // Merge only the requested part while holding the settings lock.
    match wear_slot.as_deref() {
        Some("body") => {
            snapshot.active_preset = active_preset;
            snapshot.body_variant = normalize_body_variant(&body_variant);
            snapshot.slots.body_finish = slots.body_finish;
            snapshot.slots.shell = slots.shell;
            snapshot.slots.face = slots.face;
        }
        Some("headwear") => snapshot.slots.headwear = slots.headwear,
        Some("eyewear") => snapshot.slots.eyewear = slots.eyewear,
        Some("keyboard") => {
            if snapshot.mouse_theme.is_none() {
                snapshot.mouse_theme = snapshot.slots.keyboard.clone();
            }
            snapshot.slots.keyboard = slots.keyboard;
        }
        Some("mouse") => snapshot.mouse_theme = mouse_theme,
        Some(_) => return Err("Unknown wear slot".into()),
        None => {
            snapshot.active_preset = active_preset;
            snapshot.body_variant = normalize_body_variant(&body_variant);
            snapshot.slots = slots;
            snapshot.mouse_theme = mouse_theme;
        }
    }
    PreferencesPatch {
        posture,
        keyboard_layout,
        camera_preset: camera_preset.filter(|id| *id != snapshot.camera_preset),
        keyboard_scale,
        mouse_scale,
        scale,
        opacity,
        fps_cap,
        ..PreferencesPatch::default()
    }
    .apply(&mut snapshot);
    if usage.visible(&snapshot) != snapshot {
        return Err("Reward not unlocked".into());
    }
    // Re-selecting a guest default must never overwrite a signed-out owner's saved look.
    if !usage.member() {
        return Ok(current);
    }
    save_settings(&app, &snapshot)?;
    let previous = std::mem::replace(&mut *guard, snapshot.clone());
    drop(guard);

    resize_pet_window(&app, &previous, &snapshot);
    emit_settings(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
async fn start_pet_drag(
    drag: pet_drag::Drag,
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<PhysicalPosition<i32>>, String> {
    let label = window.label().to_string();
    if label != "main" {
        drag_debug::log_event(
            "rust",
            "drag.rust.rejected",
            &serde_json::json!({ "reason": "non_main_window", "label": label }),
        );
        return Err("pet dragging requires the pet window".into());
    }
    let (position_locked, click_through) = state
        .settings
        .lock()
        .map(|s| (s.position_locked, s.click_through))
        .map_err(|_| "settings lock poisoned")?;
    let pos_before = window
        .outer_position()
        .ok()
        .map(|p| serde_json::json!({ "x": p.x, "y": p.y }));
    drag_debug::log_event(
        "rust",
        "drag.rust.start_requested",
        &serde_json::json!({
            "positionLocked": position_locked,
            "clickThrough": click_through,
            "optionHeld": input::input_hook::option_held(),
            "posBefore": pos_before,
        }),
    );
    if position_locked {
        return Ok(None);
    }
    #[cfg(windows)]
    {
        let app = window.app_handle().clone();
        tauri::async_runtime::spawn_blocking(move || {
            pet_drag::follow(&window, drag, || {
                app.state::<AppState>()
                    .settings
                    .lock()
                    .map_or(true, |s| s.position_locked)
            })
        })
        .await
        .map_err(|error| error.to_string())?
    }
    #[cfg(not(windows))]
    {
        let _ = drag;
        system_drag(window, pos_before).await
    }
}

#[cfg(not(windows))]
async fn system_drag(
    window: tauri::WebviewWindow,
    pos_before: Option<serde_json::Value>,
) -> Result<Option<PhysicalPosition<i32>>, String> {
    let started_at = std::time::Instant::now();
    if let Err(error) = window.start_dragging() {
        let msg = error.to_string();
        drag_debug::log_event(
            "rust",
            "drag.rust.start_dragging_err",
            &serde_json::json!({ "error": msg }),
        );
        return Err(msg);
    }
    drag_debug::log_event(
        "rust",
        "drag.rust.start_dragging_ok",
        &serde_json::json!({ "elapsedMs": started_at.elapsed().as_millis() as u64 }),
    );
    #[cfg(target_os = "macos")]
    tauri::async_runtime::spawn_blocking(platform::macos_window::wait_for_drag_completion)
        .await
        .map_err(|error| error.to_string())?;
    let end = window.outer_position().ok();
    let pos_after = end.map(|p| serde_json::json!({ "x": p.x, "y": p.y }));
    drag_debug::log_event(
        "rust",
        "drag.rust.completed",
        &serde_json::json!({
            "elapsedMs": started_at.elapsed().as_millis() as u64,
            "posBefore": pos_before,
            "posAfter": pos_after,
        }),
    );
    Ok(end.filter(|_| pos_before != pos_after))
}

#[tauri::command]
fn save_window_position(app: AppHandle, state: State<'_, AppState>, x: i32, y: i32) {
    if let Ok(mut guard) = state.settings.lock() {
        drag_debug::log_event(
            "rust",
            "drag.rust.save_position",
            &serde_json::json!({
                "x": x,
                "y": y,
                "positionLocked": guard.position_locked,
            }),
        );
        if guard.position_locked {
            return;
        }
        guard.x = Some(x);
        guard.y = Some(y);
        let _ = save_settings(&app, &guard);
    }
}

#[tauri::command]
fn set_click_through(app: AppHandle, enabled: bool) {
    apply_click_through_and_save(&app, enabled);
}

#[tauri::command]
fn set_global_input_enabled(app: AppHandle, enabled: bool) -> PermissionStatus {
    apply_global_input_and_save(&app, enabled);
    input::permission::probe_permission_status()
}

#[tauri::command]
fn get_permission_status() -> PermissionStatus {
    input::permission::probe_permission_status()
}

#[tauri::command]
fn request_input_permission(target: String) -> Result<PermissionStatus, String> {
    input::permission::request_or_open_settings(&target)
}

#[tauri::command]
async fn open_settings(app: AppHandle) -> Result<(), String> {
    open_settings_window(&app)
}

#[tauri::command]
fn list_workshop_packs(app: AppHandle) -> Vec<InstalledWorkshopPack> {
    workshop::list_installed_packs(&app)
}

fn skin_directory_path(app: &AppHandle, settings: &AppSettings) -> PathBuf {
    settings.skin_directory.clone().unwrap_or_else(|| workshop::default_packs_root(app))
}

fn ensure_settings_window(window: &tauri::WebviewWindow) -> Result<(), String> {
    if window.label() == "settings" {
        Ok(())
    } else {
        Err("This action is available from the settings window".into())
    }
}

#[cfg(windows)]
pub fn prepare_windows_elevation() -> Result<(), String> {
    updater::check_runtime()?;
    windows_elevation::prepare_startup()
}

#[tauri::command]
async fn restart_as_administrator(window: tauri::WebviewWindow, app: AppHandle) -> Result<(), String> {
    ensure_settings_window(&window)?;
    windows_elevation::restart_as_administrator(app).await
}

#[tauri::command]
fn get_skin_directory(window: tauri::WebviewWindow, app: AppHandle) -> Result<PathBuf, String> {
    ensure_settings_window(&window)?;
    let state = app.state::<AppState>();
    let settings = state.settings.lock().map_err(|_| "settings lock poisoned")?;
    Ok(skin_directory_path(&app, &settings))
}

#[tauri::command]
async fn change_skin_directory(
    window: tauri::WebviewWindow,
    app: AppHandle,
    use_default: bool,
    copy_existing: bool,
) -> Result<Option<PathBuf>, String> {
    ensure_settings_window(&window)?;
    let selected = if use_default {
        None
    } else {
        let current = get_skin_directory(window.clone(), app.clone())?;
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        app.dialog()
            .file()
            .set_parent(&window)
            .set_directory(current)
            .pick_folder(move |folder| { let _ = send.send(folder); });
        let selection = tauri::async_runtime::spawn_blocking(move || receive.recv())
            .await.map_err(|error| error.to_string())?
            .map_err(|error| error.to_string())?;
        let Some(folder) = selection else { return Ok(None) };
        Some(folder.into_path().map_err(|error| error.to_string())?)
    };
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let mut settings = state.settings.lock().map_err(|_| "settings lock poisoned")?;
        let source = skin_directory_path(&app, &settings);
        let default_path = workshop::default_packs_root(&app);
        if selected.is_none() {
            std::fs::create_dir_all(&default_path).map_err(|error| error.to_string())?;
        }
        let destination = workshop::validate_skin_directory(selected.as_deref().unwrap_or(&default_path))?;
        workshop::validate_directory_switch(&source, &destination)?;
        let mut snapshot = settings.clone();
        snapshot.skin_directory = selected.map(|_| destination.clone());
        let commit = || save_settings(&app, &snapshot);
        if copy_existing {
            workshop::copy_installed_packs(&source, &destination, commit)?;
        } else {
            commit()?;
        }
        *settings = snapshot.clone();
        drop(settings);
        emit_settings(&app, &snapshot);
        Ok(Some(destination))
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
fn open_skin_directory(window: tauri::WebviewWindow, app: AppHandle) -> Result<(), String> {
    let path = get_skin_directory(window, app.clone())?;
    if !path.exists() && path == workshop::default_packs_root(&app) {
        std::fs::create_dir_all(&path).map_err(|error| error.to_string())?;
    }
    let path = workshop::validate_skin_directory(&path)?;
    open_system_target(path.as_os_str())
}

#[tauri::command]
fn import_workshop_pack_bytes(
    app: AppHandle,
    bytes: Vec<u8>,
) -> Result<InstalledWorkshopPack, String> {
    workshop::import_taengpack_bytes(&app, &bytes)
}

#[tauri::command]
fn export_workshop_preset_bytes(
    preset_json: String,
    pack_id: String,
    name: String,
) -> Result<Vec<u8>, String> {
    workshop::export_preset_taengpack(&preset_json, &pack_id, &name)
}

#[tauri::command]
fn preview_workshop_state(app: AppHandle, state_name: String) {
    app.state::<guards::audio_beat::Monitor>()
        .preview(matches!(state_name.as_str(), "sleep" | "privacy"));
    let _ = app.emit("taeng-preview-state", state_name);
}

#[tauri::command]
fn get_windows_autostart() -> Result<bool, String> {
    win_autostart::is_autostart_enabled()
}

#[tauri::command]
fn set_windows_autostart(window: tauri::WebviewWindow, enabled: bool) -> Result<bool, String> {
    ensure_settings_window(&window)?;
    win_autostart::set_windows_autostart(enabled)?;
    let actual = win_autostart::is_autostart_enabled()?;
    #[cfg(windows)]
    sync::record_intents(window.app_handle(), &[("autostart", Some(actual))])?;
    Ok(actual)
}

pub fn apply_click_through_and_save(app: &AppHandle, enabled: bool) {
    if apply_preferences(
        app,
        PreferencesPatch {
            click_through: Some(enabled),
            ..PreferencesPatch::default()
        },
    ).is_ok() {
        let _ = sync::record_intents(app, &[("clickThrough", Some(enabled))]);
    }
}

pub(crate) fn sync_click_through(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        platform::macos_window::sync_click_through(&win);
        #[cfg(windows)]
        let through = app.state::<AppState>().settings.lock().map(|s| s.click_through).ok();
        #[cfg(windows)]
        if let Some(through) = through {
            platform::windows_display::sync_click_through(
                &win,
                through,
                input::input_hook::alt_held(),
            );
        }
        #[cfg(all(not(target_os = "macos"), not(windows)))]
        if let Ok(settings) = app.state::<AppState>().settings.lock() {
            let _ = win.set_ignore_cursor_events(settings.click_through);
        }
    }
}

pub fn apply_global_input_and_save(app: &AppHandle, enabled: bool) {
    let _ = apply_preferences(
        app,
        PreferencesPatch {
            global_input_enabled: Some(enabled),
            ..PreferencesPatch::default()
        },
    );
}

impl AppState {
    fn visuals_hidden(&self) -> bool {
        self.paused.load(Ordering::SeqCst) || self.fullscreen_hidden.load(Ordering::SeqCst)
    }
}

#[tauri::command]
fn visual_state(state: State<'_, AppState>) -> (bool, bool, bool, bool) {
    (
        state.visuals_hidden(),
        input::input_hook::password_privacy_active(),
        state.power_save.load(Ordering::SeqCst),
        state.paused.load(Ordering::SeqCst),
    )
}

fn publish_visibility(app: &AppHandle) {
    let _ = app.emit_to("main", "taeng-visibility", visual_state(app.state::<AppState>()));
}

fn reconcile_pet_visibility(app: &AppHandle, manual_hidden: bool, fullscreen_hidden: bool) -> bool {
    let Some(window) = app.get_webview_window("main") else {
        return false;
    };
    let desired_visible = !manual_hidden && !fullscreen_hidden;
    match window.is_visible() {
        Ok(visible) if visible == desired_visible => true,
        Ok(_) if desired_visible => window.show().is_ok(),
        Ok(_) => window.hide().is_ok(),
        Err(_) => false,
    }
}

fn set_fullscreen_hidden(app: &AppHandle, hidden: bool) -> bool {
    let state = app.state::<AppState>();
    if !reconcile_pet_visibility(app, state.paused.load(Ordering::SeqCst), hidden) {
        return false;
    }
    state.fullscreen_hidden.store(hidden, Ordering::SeqCst);
    publish_visibility(app);
    true
}

#[tauri::command]
fn toggle_pet_visibility(app: AppHandle) -> Result<(), String> {
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let state = handle.state::<AppState>();
        let manual_hidden = !state.paused.load(Ordering::SeqCst);
        if reconcile_pet_visibility(
            &handle,
            manual_hidden,
            state.fullscreen_hidden.load(Ordering::SeqCst),
        ) {
            state.paused.store(manual_hidden, Ordering::SeqCst);
            publish_visibility(&handle);
            input::input_hook::set_paused(manual_hidden);
            cursor::set_paused(&handle, manual_hidden);
        }
    })
    .map_err(|error| error.to_string())
}

#[tauri::command]
fn reset_pet_position(app: AppHandle) -> Result<(), String> {
    let win = app.get_webview_window("main").ok_or("pet window unavailable")?;
    #[cfg(target_os = "macos")]
    let placed = platform::macos_window::place_bottom_right(&win, None);
    #[cfg(windows)]
    let placed = platform::windows_display::place_bottom_right(&win, None);
    #[cfg(not(any(target_os = "macos", windows)))]
    let placed = win.center().is_ok();
    if !placed {
        return Err("could not place pet window".into());
    }
    let state = app.state::<AppState>();
    let mut guard = state.settings.lock().map_err(|_| "settings lock poisoned")?;
    let mut snapshot = guard.clone();
    snapshot.x = None;
    snapshot.y = None;
    snapshot.display_id = None;
    snapshot.click_through = false;
    save_settings(&app, &snapshot)?;
    *guard = snapshot.clone();
    drop(guard);
    sync_click_through(&app);
    emit_settings(&app, &snapshot);
    Ok(())
}

#[tauri::command]
fn open_release_page() -> Result<(), String> {
    open_project_page(updater::RELEASE_PAGE_URL)
}

#[tauri::command]
fn open_official_website() -> Result<(), String> {
    open_project_page("https://taenggeu.zeromart.cc.cd/")
}

fn open_project_page(url: &str) -> Result<(), String> {
    open_system_target(url.as_ref())
}

fn open_system_target(target: &std::ffi::OsStr) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(windows)]
    let program = "explorer.exe";
    #[cfg(not(any(target_os = "macos", windows)))]
    let program = "xdg-open";
    std::process::Command::new(program)
        .arg(target)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

fn preferred_theme(theme: &str) -> Option<Theme> {
    match theme {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    }
}

#[tauri::command]
fn take_tray_update_request(state: State<'_, AppState>) -> bool {
    state.tray_update_requested.swap(false, Ordering::AcqRel)
}

pub(crate) fn open_settings_for_update(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    state.tray_update_requested.store(true, Ordering::Release);
    if let Err(error) = open_settings_window(app) {
        state.tray_update_requested.store(false, Ordering::Release);
        return Err(error);
    }
    app.emit_to("settings", "taeng-tray-update", ()).map_err(|error| error.to_string())
}

#[tauri::command]
fn settings_window_open(app: AppHandle) -> bool {
    app.get_webview_window("settings").is_some()
}

// Call from outside the event loop because WebView2 window creation can block it.
pub(crate) fn open_settings_window(app: &AppHandle) -> Result<(), String> {
    open_settings_page(app, false)
}

pub(crate) fn open_settings_page(app: &AppHandle, my: bool) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _guard = state
        .settings_window
        .lock()
        .map_err(|_| "settings window lock poisoned")?;

    if let Some(win) = app.get_webview_window("settings") {
        if my {
            win.eval("if(location.hash==='#my'){window.dispatchEvent(new Event('hashchange'))}else{location.hash='my'}")
                .map_err(|e| e.to_string())?;
        }
        win.unminimize().map_err(|e| e.to_string())?;
        win.show().map_err(|e| e.to_string())?;
        return win.set_focus().map_err(|e| e.to_string());
    }

    let theme = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")
        .map(|settings| preferred_theme(&settings.theme))?;
    let labels = DesktopLabels::for_locale(current_locale(app));
    let page = if my { "settings.html#my" } else { "settings.html" };
    let builder = WebviewWindowBuilder::new(app, "settings", WebviewUrl::App(page.into()))
        .title(labels.settings_title)
        .theme(theme)
        .inner_size(860.0, 680.0)
        .min_inner_size(420.0, 420.0)
        .resizable(true);
    // Keep the native window name and drag region. The sidebar carries the visible title.
    #[cfg(target_os = "macos")]
    let builder = builder.hidden_title(true);
    let window = builder
        .build()
        .map_err(|e| format!("open settings window: {e}"))?;
    let handle = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let _ = handle.emit_to("main", "taeng-settings-open", false);
        }
    });
    let _ = app.emit_to("main", "taeng-settings-open", true);
    let _ = window.set_title(DesktopLabels::for_locale(current_locale(app)).settings_title);
    Ok(())
}

pub fn open_workshop_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("workshop") {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    let labels = DesktopLabels::for_locale(current_locale(app));
    let window =
        WebviewWindowBuilder::new(app, "workshop", WebviewUrl::App("workshop.html".into()))
            .title(labels.workshop_title)
            .inner_size(980.0, 660.0)
            .min_inner_size(820.0, 560.0)
            .resizable(true)
            .build()
            .map_err(|e| format!("open workshop window: {e}"))?;
    let _ = window.set_title(DesktopLabels::for_locale(current_locale(app)).workshop_title);
    Ok(())
}

pub fn run() {
    let builder = tauri::Builder::default();
    let context = tauri::generate_context!();
    #[cfg(windows)]
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--restore-cursors-for-uninstall")) {
        let result = (|| {
            let roaming = std::env::var_os("APPDATA").ok_or("APPDATA unavailable")?;
            let local = std::env::var_os("LOCALAPPDATA").ok_or("LOCALAPPDATA unavailable")?;
            let bundle = &context.config().identifier;
            let directory = std::path::PathBuf::from(roaming).join(bundle);
            let backup = directory.join("cursor-backup.json");
            if !backup.try_exists().map_err(|error| error.to_string())? {
                return Ok(());
            }
            let _cursor_session = cursor::win_cursors::lock_cursor_directory(&directory)?;
            cursor::win_cursors::restore_from_backup(
                &backup,
                &std::path::PathBuf::from(local).join(bundle).join("cursors"),
                |_| {},
            )
            .map(|_| ())
        })();
        std::process::exit(if result.is_ok() { 0 } else { 1 });
    }
    #[cfg(target_os = "macos")]
    let (builder, context) = updater::configure_macos(builder, context);
    builder
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let handle = app.handle();
            #[cfg(feature = "passport-lab")]
            assert!(matches!(
                handle.config().identifier.as_str(),
                "dev.taenggeu.passport124" | "dev.taenggeu.passport124.qa" | "dev.taenggeu.passport124.mail"
            ));
            #[cfg(windows)]
            if let Err(error) = win_autostart::repair_existing() {
                eprintln!("Could not refresh startup path: {error}");
            }
            let (initial_settings, settings_recovered) = load_settings(handle);
            handle.set_theme(preferred_theme(&initial_settings.theme));
            let settings_arc = Arc::new(Mutex::new(initial_settings.clone()));
            let paused_arc = Arc::new(AtomicBool::new(false));

            app.manage(guards::music::MusicPlayback::default());
            app.manage(usage::Usage::new(config::config_dir(handle).join("usage.json")));
            app.manage(sync::SyncStore::new(config::config_dir(handle).join("sync.json")));
            let member = handle.state::<sync::SyncStore>().snapshot().is_ok_and(|s| s.passport.is_some());
            handle.state::<usage::Usage>().signed_in.store(member, Ordering::Release);
            usage::Usage::start(handle.clone());
            app.manage(workshop::user_data::WorkshopData::default());
            app.manage(workshop::backup::BackupSelection::default());

            app.manage(AppState {
                settings: settings_arc.clone(),
                paused: paused_arc.clone(),
                fullscreen_hidden: AtomicBool::new(false),
                power_save: AtomicBool::new(false),
                settings_window: Mutex::new(()),
                settings_recovered: AtomicBool::new(settings_recovered),
                tray_update_requested: AtomicBool::new(false),
            });

            #[cfg(not(feature = "passport-lab"))]
            sync::start(handle.clone());
            app.manage(guards::audio_beat::Monitor::start(handle.clone()));
            guards::music::start(handle.clone());

            if let Some(win) = app.get_webview_window("main") {
                let (w, h) = platform::window_dimensions(
                    &initial_settings.keyboard_layout,
                    initial_settings.scale,
                );
                let _ = win.set_size(Size::Logical(LogicalSize { width: w, height: h }));

                #[cfg(target_os = "macos")]
                {
                    platform::macos_window::configure_pet_window(&win, initial_settings.always_on_top);
                    if let (Some(x), Some(y)) = (initial_settings.x, initial_settings.y) {
                        let _ = win.set_position(PhysicalPosition::new(x, y));
                        platform::macos_window::clamp_to_screens(&win);
                    } else {
                        let _ = platform::macos_window::place_bottom_right(
                            &win,
                            initial_settings.display_id.as_deref(),
                        );
                    }
                    platform::macos_window::register_display_change_observer(handle);
                }
                #[cfg(windows)]
                {
                    platform::windows_display::configure_pet_window(
                        &win,
                        initial_settings.always_on_top,
                    );
                    if let (Some(x), Some(y)) = (initial_settings.x, initial_settings.y) {
                        let _ = win.set_position(PhysicalPosition::new(x, y));
                        platform::windows_display::clamp_to_screens(&win);
                    } else {
                        let _ = platform::windows_display::place_bottom_right(
                            &win,
                            initial_settings.display_id.as_deref(),
                        );
                    }
                }
                #[cfg(not(any(target_os = "macos", windows)))]
                let _ = win.set_always_on_top(initial_settings.always_on_top);
            }

            cursor::init(handle, &initial_settings);
            tray::setup_tray(handle)?;
            sync_native_language(handle);
            input::input_hook::start(handle.clone(), initial_settings.global_input_enabled);
            guards::privacy::start_password_privacy_watcher(
                handle.clone(),
                settings_arc.clone(),
                paused_arc.clone(),
            );
            guards::game_detect::start_fullscreen_power_watcher(
                handle.clone(),
                settings_arc,
                paused_arc,
                set_fullscreen_hidden,
            );
            #[cfg(not(feature = "passport-lab"))]
            updater::start_background_update_check(handle.clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            reminders_muted,
            pet_size::size_pet,
            pet_hit::pet_regions,
            finish_pet,
            visual_state,
            get_settings,
            settings_recovered,
            #[cfg(feature = "passport-lab")]
            usage::lab::passport_partition,
            usage::get_usage,
            usage::welcome_usage,
            settings_window_open,
            usage::reward_state,
            usage::complete_focus,
            usage::record_pet_interaction,
            usage::record_workshop_event,
            usage::take_celebrations,
            sync::get_sync_state,
            sync::account::resolve_cloud_change,
            sync::save_sync_session,
            sync::clear_sync_session,
            sync::set_sync_preferences,
            sync::scheduler::run_sync,
            sync::save_passport_file,
            guards::music::get_music_playing,
            guards::music::control_media,
            guards::audio_beat::audio_beat_status,
            usage::set_usage_enabled,
            usage::clear_usage,
            workshop::user_data::read_workshop_data,
            workshop::user_data::write_workshop_data,
            workshop::backup::export_user_backup,
            workshop::backup::preview_user_backup,
            workshop::backup::restore_user_backup,
            workshop::backup::dismiss_user_backup,
            cursor::apply_cursor_pack,
            cursor::record_cursor_frontend_failure,
            #[cfg(windows)]
            cursor::diagnostics::export_cursor_diagnostics,
            take_tray_update_request,
            cursor::restore_system_cursors,
            #[cfg(target_os = "macos")]
            cursor::export_macos_cape,
            update_appearance,
            update_preferences,
            start_pet_drag,
            save_window_position,
            drag_debug::is_drag_debug_enabled,
            drag_debug::debug_log_drag,
            toggle_pet_visibility,
            reset_pet_position,
            open_release_page,
            open_official_website,
            set_click_through,
            set_global_input_enabled,
            get_permission_status,
            render_status::render_environment,
            render_status::set_mouse_wake,
            request_input_permission,
            open_settings,
            list_workshop_packs,
            get_skin_directory,
            change_skin_directory,
            open_skin_directory,
            import_workshop_pack_bytes,
            export_workshop_preset_bytes,
            preview_workshop_state,
            #[cfg(windows)]
            windows_storage::manage_storage,
            get_windows_autostart,
            set_windows_autostart,
            windows_elevation::windows_elevation_status,
            restart_as_administrator,
            updater::check_for_updates,
            updater::get_cached_update_info,
            updater::install_available_update,
        ])
        .build(context)
        .expect("error while building TaenggeuPet")
        .run(|app, event| {
            #[cfg(windows)]
            if matches!(event, tauri::RunEvent::Ready) {
                windows_elevation::startup_ready();
                updater::startup_ready();
            }
            if matches!(event, tauri::RunEvent::Exit) {
                if let Err(error) = app.state::<usage::Usage>().flush() {
                    eprintln!("Unable to save usage totals on exit: {error}");
                }
                app.state::<guards::audio_beat::Monitor>().stop();
                cursor::on_app_exit(app);
            }
        });
}
