mod config;
mod guards;
mod input;
mod platform;
mod tray;
mod updater;
mod win_autostart;
mod workshop;

use config::{
    load_settings, normalize_body_variant, save_settings, AppSettings, PreferencesPatch,
    WorkshopSlotSelection,
};
use input::permission::PermissionStatus;
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalPosition, Size, State, Theme, WebviewUrl,
    WebviewWindowBuilder,
};
use workshop::InstalledWorkshopPack;

pub struct AppState {
    pub settings: Arc<Mutex<AppSettings>>,
    pub paused: Arc<AtomicBool>,
    settings_window: Mutex<()>,
}

fn emit_settings(app: &AppHandle, settings: &AppSettings) {
    let _ = app.emit("taeng-settings", settings);
    tray::sync_tray_checks(app);
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> AppSettings {
    state
        .settings
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| AppSettings::default())
}

#[tauri::command]
fn update_preferences(app: AppHandle, patch: PreferencesPatch) -> Result<AppSettings, String> {
    apply_preferences(&app, patch)
}

fn apply_preferences(app: &AppHandle, patch: PreferencesPatch) -> Result<AppSettings, String> {
    let state = app.state::<AppState>();
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?;
    let mut snapshot = guard.clone();
    patch.apply(&mut snapshot);
    if snapshot == *guard {
        return Ok(snapshot);
    }
    save_settings(app, &snapshot)?;
    let previous = std::mem::replace(&mut *guard, snapshot.clone());
    drop(guard);

    resize_pet_window(app, &previous, &snapshot);
    if snapshot.theme != previous.theme {
        if let Some(win) = app.get_webview_window("settings") {
            let _ = win.set_theme(settings_window_theme(&snapshot.theme));
        }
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
    tints: BTreeMap<String, BTreeMap<String, String>>,
    keyboard_layout: Option<String>,
    render_mode: Option<String>,
    camera_preset: Option<String>,
    keyboard_scale: Option<f64>,
    mouse_scale: Option<f64>,
    scale: Option<f64>,
    opacity: Option<f64>,
    fps_cap: Option<u32>,
) -> Result<AppSettings, String> {
    let mut guard = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")?;
    let mut snapshot = guard.clone();
    snapshot.active_preset = active_preset;
    snapshot.body_variant = normalize_body_variant(&body_variant);
    snapshot.slots = slots;
    snapshot.tints = tints;
    PreferencesPatch {
        posture,
        keyboard_layout,
        render_mode,
        camera_preset,
        keyboard_scale,
        mouse_scale,
        scale,
        opacity,
        fps_cap,
        ..PreferencesPatch::default()
    }
    .apply(&mut snapshot);
    save_settings(&app, &snapshot)?;
    let previous = std::mem::replace(&mut *guard, snapshot.clone());
    drop(guard);

    resize_pet_window(&app, &previous, &snapshot);
    emit_settings(&app, &snapshot);
    Ok(snapshot)
}

#[tauri::command]
fn save_window_position(app: AppHandle, state: State<'_, AppState>, x: i32, y: i32) {
    if let Ok(mut guard) = state.settings.lock() {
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
fn request_input_permission(target: String) -> PermissionStatus {
    input::permission::request_or_open_settings(&target)
}

#[tauri::command]
async fn open_settings(app: AppHandle) -> Result<(), String> {
    open_settings_window(&app)
}

#[tauri::command]
fn open_workshop(app: AppHandle) -> Result<(), String> {
    open_workshop_window(&app)
}

#[tauri::command]
fn list_workshop_packs(app: AppHandle) -> Vec<InstalledWorkshopPack> {
    workshop::list_installed_packs(&app)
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
    let _ = app.emit("taeng-preview-state", state_name);
}

#[tauri::command]
fn get_windows_autostart() -> bool {
    win_autostart::is_autostart_enabled()
}

#[tauri::command]
fn set_windows_autostart(app: AppHandle, enabled: bool) -> Result<bool, String> {
    win_autostart::set_windows_autostart(enabled)?;
    tray::sync_tray_checks(&app);
    Ok(win_autostart::is_autostart_enabled())
}

pub fn apply_click_through_and_save(app: &AppHandle, enabled: bool) {
    let _ = apply_preferences(
        app,
        PreferencesPatch {
            click_through: Some(enabled),
            ..PreferencesPatch::default()
        },
    );
}

pub(crate) fn sync_click_through(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        platform::macos_window::sync_click_through(&win);
        #[cfg(windows)]
        if let Ok(settings) = app.state::<AppState>().settings.lock() {
            platform::windows_display::sync_click_through(
                &win,
                settings.click_through,
                input::input_hook::alt_held(),
            );
        }
        #[cfg(all(not(target_os = "macos"), not(windows)))]
        if let Ok(settings) = app.state::<AppState>().settings.lock() {
            let _ = win.set_ignore_cursor_events(settings.click_through);
        }
    }
}

pub fn apply_fps_cap_and_save(app: &AppHandle, fps_cap: u32) {
    let _ = apply_preferences(
        app,
        PreferencesPatch {
            fps_cap: Some(fps_cap),
            ..PreferencesPatch::default()
        },
    );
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

pub fn apply_privacy_guard_and_save(app: &AppHandle, enabled: bool) {
    let _ = apply_preferences(
        app,
        PreferencesPatch {
            privacy_password_guard: Some(enabled),
            ..PreferencesPatch::default()
        },
    );
}

pub fn apply_power_save_and_save(app: &AppHandle, enabled: bool) {
    let _ = apply_preferences(
        app,
        PreferencesPatch {
            power_save_fullscreen: Some(enabled),
            ..PreferencesPatch::default()
        },
    );
}

pub fn apply_render_mode_and_save(app: &AppHandle, mode: &str) {
    let _ = apply_preferences(
        app,
        PreferencesPatch {
            render_mode: Some(mode.to_string()),
            ..PreferencesPatch::default()
        },
    );
}

pub fn apply_preset_and_save(app: &AppHandle, preset_id: &str) {
    if let Ok(mut guard) = app.state::<AppState>().settings.lock() {
        guard.active_preset = preset_id.to_string();
        match preset_id {
            "baked-egg-official" => {
                guard.body_variant = "regular".to_string();
                guard.slots = WorkshopSlotSelection {
                    body_finish: Some("baked-caramel".to_string()),
                    shell: Some("baked-caramel-shell".to_string()),
                    face: Some("official-omega".to_string()),
                    headwear: Some("polka-dot-cap".to_string()),
                    eyewear: Some("round-sunglasses".to_string()),
                    keyboard: Some("walnut-65".to_string()),
                };
            }
            _ => {
                guard.body_variant = "regular".to_string();
                guard.slots = WorkshopSlotSelection::default();
            }
        }
        let _ = save_settings(app, &guard);
        let snapshot = guard.clone();
        drop(guard);
        emit_settings(app, &snapshot);
    }
}

pub fn toggle_pet_visibility(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(true);
        if visible {
            let _ = win.hide();
            app.state::<AppState>().paused.store(true, Ordering::SeqCst);
            input::input_hook::set_paused(true);
        } else {
            let _ = win.show();
            app.state::<AppState>().paused.store(false, Ordering::SeqCst);
            input::input_hook::set_paused(false);
        }
        tray::sync_tray_checks(app);
    }
}

pub fn reset_pet_position(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        #[cfg(target_os = "macos")]
        {
            let _ = platform::macos_window::place_bottom_right(&win, None);
        }
        #[cfg(windows)]
        {
            let _ = platform::windows_display::place_bottom_right(&win, None);
        }
        if let Ok(mut guard) = app.state::<AppState>().settings.lock() {
            guard.x = None;
            guard.y = None;
            guard.click_through = false;
            let _ = save_settings(app, &guard);
            let snapshot = guard.clone();
            drop(guard);
            sync_click_through(app);
            emit_settings(app, &snapshot);
        }
    }
}

// Call from outside the event loop because WebView2 window creation can block it.
fn settings_window_theme(theme: &str) -> Option<Theme> {
    match theme {
        "light" => Some(Theme::Light),
        "dark" => Some(Theme::Dark),
        _ => None,
    }
}

pub(crate) fn open_settings_window(app: &AppHandle) -> Result<(), String> {
    let state = app.state::<AppState>();
    let _guard = state
        .settings_window
        .lock()
        .map_err(|_| "settings window lock poisoned")?;

    if let Some(win) = app.get_webview_window("settings") {
        win.unminimize().map_err(|e| e.to_string())?;
        win.show().map_err(|e| e.to_string())?;
        return win.set_focus().map_err(|e| e.to_string());
    }

    let theme = state
        .settings
        .lock()
        .map_err(|_| "settings lock poisoned")
        .map(|settings| settings_window_theme(&settings.theme))?;
    WebviewWindowBuilder::new(app, "settings", WebviewUrl::App("settings.html".into()))
        .title("TaenggeuPet · 设置")
        .theme(theme)
        .inner_size(860.0, 680.0)
        .min_inner_size(420.0, 420.0)
        .resizable(true)
        .build()
        .map_err(|e| format!("open settings window: {e}"))?;
    Ok(())
}

pub fn open_workshop_window(app: &AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("workshop") {
        let _ = win.show();
        let _ = win.set_focus();
        return Ok(());
    }
    WebviewWindowBuilder::new(app, "workshop", WebviewUrl::App("workshop.html".into()))
        .title("TaenggeuPet · 泰蛋分块皮肤与饰品工坊")
        .inner_size(980.0, 660.0)
        .min_inner_size(820.0, 560.0)
        .resizable(true)
        .build()
        .map_err(|e| format!("open workshop window: {e}"))?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            let handle = app.handle();
            let initial_settings = load_settings(handle);
            let settings_arc = Arc::new(Mutex::new(initial_settings.clone()));
            let paused_arc = Arc::new(AtomicBool::new(false));

            app.manage(AppState {
                settings: settings_arc.clone(),
                paused: paused_arc.clone(),
                settings_window: Mutex::new(()),
            });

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

            tray::setup_tray(handle)?;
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
            );
            updater::start_background_update_check(handle.clone());

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            update_appearance,
            update_preferences,
            save_window_position,
            set_click_through,
            set_global_input_enabled,
            get_permission_status,
            request_input_permission,
            open_workshop,
            open_settings,
            list_workshop_packs,
            import_workshop_pack_bytes,
            export_workshop_preset_bytes,
            preview_workshop_state,
            get_windows_autostart,
            set_windows_autostart,
            updater::check_for_updates,
            updater::get_cached_update_info,
            updater::download_and_verify_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TaenggeuPet");
}
