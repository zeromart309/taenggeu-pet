use crate::locale::{current_locale, DesktopLabels};
#[cfg(windows)]
use crate::windows_elevation::{restart_as_administrator, windows_elevation_status};
use crate::{
    apply_click_through_and_save, open_settings_window, open_workshop_window,
    toggle_pet_visibility, AppState,
};
use std::sync::{Mutex, OnceLock};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::menu::Submenu;
use tauri::{Emitter, AppHandle, Manager, Wry};

#[derive(Clone)]
struct TrayHandles {
    focus: Submenu<Wry>,
    focus_items: Vec<MenuItem<Wry>>,
    open_settings: MenuItem<Wry>,
    open_workshop: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    show_hide: MenuItem<Wry>,
    position_lock: MenuItem<Wry>,
    click_through: CheckMenuItem<Wry>,
    #[cfg(windows)]
    restart_as_administrator: Option<MenuItem<Wry>>,
    cursor: CheckMenuItem<Wry>,
    check_for_updates: MenuItem<Wry>,
}

fn handles_store() -> &'static Mutex<Option<TrayHandles>> {
    static STORE: OnceLock<Mutex<Option<TrayHandles>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(None))
}

const TRAY_ID: &str = "taenggeu-tray";

fn pet_visible(app: &AppHandle) -> bool {
    !app.state::<AppState>().paused.load(std::sync::atomic::Ordering::SeqCst)
}

fn position_locked(app: &AppHandle) -> bool {
    app.state::<AppState>()
        .settings
        .lock()
        .map(|settings| settings.position_locked)
        .unwrap_or(false)
}

fn click_through_enabled(app: &AppHandle) -> bool {
    app.state::<AppState>()
        .settings
        .lock()
        .map(|settings| settings.click_through)
        .unwrap_or(false)
}

fn cursor_enabled(app: &AppHandle) -> bool {
    app.state::<AppState>()
        .settings
        .lock()
        .map(|settings| settings.cursor_enabled)
        .unwrap_or(false)
}

pub fn sync_tray_checks(app: &AppHandle) {
    let Some(handles) = handles_store().lock().ok().and_then(|guard| guard.clone()) else {
        return;
    };
    let labels = DesktopLabels::for_locale(current_locale(app));
    let _ = handles
        .show_hide
        .set_text(labels.visibility(pet_visible(app)));
    let _ = handles
        .position_lock
        .set_text(labels.position_lock_action(position_locked(app)));
    let _ = handles
        .click_through
        .set_checked(click_through_enabled(app));
    let _ = handles.cursor.set_checked(cursor_enabled(app));
}

pub fn sync_tray_language(app: &AppHandle, labels: &DesktopLabels) {
    let Some(handles) = handles_store().lock().ok().and_then(|guard| guard.clone()) else {
        return;
    };
    let _ = handles
        .show_hide
        .set_text(labels.visibility(pet_visible(app)));
    let _ = handles
        .position_lock
        .set_text(labels.position_lock_action(position_locked(app)));
    let names = focus_labels(app);
    let _ = handles.focus.set_text(names[0]);
    for (item, name) in handles.focus_items.iter().zip(&names[1..]) {
        let _ = item.set_text(*name);
    }
    let _ = handles.open_settings.set_text(labels.settings);
    let _ = handles.open_workshop.set_text(labels.workshop);
    let _ = handles.click_through.set_text(labels.click_through);
    let _ = handles.cursor.set_text(labels.cursor);
    let _ = handles.check_for_updates.set_text(labels.check_for_updates);
    let _ = handles.quit.set_text(labels.quit);
    #[cfg(windows)]
    if let Some(item) = handles.restart_as_administrator {
        let _ = item.set_text(labels.restart_as_administrator);
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(labels.brand));
    }
}

fn focus_labels(app: &AppHandle) -> [&'static str; 6] {
    use crate::locale::Locale::*;
    match current_locale(app) {
        Chinese => ["专注", "25 分钟", "45 分钟", "自定义", "暂停 / 继续", "结束"],
        English => ["Focus", "25 min", "45 min", "Custom", "Pause / Resume", "End"],
        Korean => ["집중", "25분", "45분", "직접 설정", "일시정지 / 계속", "종료"],
        Japanese => ["集中", "25分", "45分", "カスタム", "一時停止 / 再開", "終了"],
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let labels = DesktopLabels::for_locale(current_locale(app));
    let show_hide = MenuItem::with_id(
        app,
        "tray_show_hide",
        labels.visibility(pet_visible(app)),
        true,
        None::<&str>,
    )?;
    let position_lock = MenuItem::with_id(
        app,
        "tray_position_lock",
        labels.position_lock_action(position_locked(app)),
        true,
        None::<&str>,
    )?;
    let open_settings = MenuItem::with_id(
        app,
        "tray_open_settings",
        labels.settings,
        true,
        None::<&str>,
    )?;
    let open_workshop = MenuItem::with_id(
        app,
        "tray_open_workshop",
        labels.workshop,
        true,
        None::<&str>,
    )?;
    let click_through = CheckMenuItem::with_id(
        app,
        "tray_click_through",
        labels.click_through,
        true,
        click_through_enabled(app),
        None::<&str>,
    )?;
    let cursor = CheckMenuItem::with_id(
        app,
        "tray_cursor",
        labels.cursor,
        cfg!(any(target_os = "macos", windows)),
        cursor_enabled(app),
        None::<&str>,
    )?;
    let check_for_updates = MenuItem::with_id(app, "tray_check_updates", labels.check_for_updates, true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray_quit", labels.quit, true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let names = focus_labels(app);
    let focus = Submenu::new(app, names[0], true)?;
    let mut focus_items = Vec::new();
    for (id, name) in ["25", "45", "custom", "toggle", "stop"].iter().zip(&names[1..]) {
        let item = MenuItem::with_id(app, format!("focus_{id}"), *name, true, None::<&str>)?;
        focus.append(&item)?;
        focus_items.push(item);
    }
    let menu = Menu::with_items(
        app,
        &[
            &show_hide,
            &focus,
            &position_lock,
            &open_settings,
            &open_workshop,
            &click_through,
            &cursor,
        ],
    )?;
    #[cfg(windows)]
    let restart_as_administrator_item = if windows_elevation_status().can_restart() {
        let item = MenuItem::with_id(
            app,
            "tray_restart_as_administrator",
            labels.restart_as_administrator,
            true,
            None::<&str>,
        )?;
        menu.append(&item)?;
        Some(item)
    } else {
        None
    };
    menu.append_items(&[&separator, &check_for_updates, &quit])?;

    if let Ok(mut guard) = handles_store().lock() {
        *guard = Some(TrayHandles {
            focus,
            focus_items,
            open_settings,
            open_workshop,
            quit,
            show_hide,
            position_lock,
            click_through,
            #[cfg(windows)]
            restart_as_administrator: restart_as_administrator_item,
            cursor,
            check_for_updates,
        });
    }

    let icon = Image::from_bytes(include_bytes!("../icons/tray-icon-egg.png"))?;

    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(labels.brand)
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::DoubleClick {
                button: MouseButton::Left,
                ..
            } = event
            {
                let _ = open_workshop_window(tray.app_handle());
            } else if let TrayIconEvent::Click {
                button: MouseButton::Right,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                sync_tray_checks(tray.app_handle());
            }
        })
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show_hide" => {
                if let Err(error) = toggle_pet_visibility(app.clone()) {
                    eprintln!("Toggle pet visibility: {error}");
                }
            }
            "tray_position_lock" => {
                let patch = crate::config::PreferencesPatch {
                    position_locked: Some(!position_locked(app)),
                    ..Default::default()
                };
                if let Err(error) = crate::apply_preferences(app, patch) {
                    eprintln!("Toggle pet position lock: {error}");
                }
            }
            "tray_open_settings" => {
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let _ = open_settings_window(&app);
                });
            }
            "tray_open_workshop" => {
                let _ = open_workshop_window(app);
            }
            "tray_click_through" => {
                let next = !app
                    .state::<AppState>()
                    .settings
                    .lock()
                    .map(|s| s.click_through)
                    .unwrap_or(false);
                apply_click_through_and_save(app, next);
            }
            "tray_cursor" => {
                let result = crate::apply_preferences(app, crate::config::PreferencesPatch {
                    cursor_enabled: Some(!cursor_enabled(app)),
                    ..Default::default()
                });
                if let Err(error) = result {
                    eprintln!("Change cursor mode: {error}");
                    sync_tray_checks(app);
                }
            }
            "tray_check_updates" => {
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    if let Err(error) = crate::open_settings_for_update(&app) {
                        eprintln!("Open update settings: {error}");
                    }
                });
            }
            id if id.starts_with("focus_") => {
                let _ = app.emit("taeng-focus", &id[6..]);
            }
            "tray_quit" => app.exit(0),
            #[cfg(windows)]
            "tray_restart_as_administrator" => {
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    if let Err(error) = restart_as_administrator(app.clone()).await {
                        if matches!(error.as_str(), "restartFailed" | "startupFailed") {
                            show_elevation_error(app);
                        }
                    }
                });
            }
            _ => {}
        })
        .build(app)?;

    Ok(())
}

#[cfg(windows)]
fn show_elevation_error(app: AppHandle) {
    use crate::locale::Locale;
    use windows_sys::Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK};

    let locale = current_locale(&app);
    let title = DesktopLabels::for_locale(locale).restart_as_administrator;
    let message = match locale {
        Locale::Chinese => "无法以管理员身份重启泰蛋。当前实例仍在运行。",
        Locale::English => "TaenggeuPet could not restart as administrator. The current instance is still running.",
        Locale::Korean => "탱그를 관리자 권한으로 다시 시작할 수 없습니다. 현재 앱은 계속 실행됩니다.",
        Locale::Japanese => "TaenggeuPet を管理者として再起動できませんでした。現在のアプリは引き続き実行中です。",
    };
    let title: Vec<_> = title.encode_utf16().chain([0]).collect();
    let message: Vec<_> = message.encode_utf16().chain([0]).collect();
    tauri::async_runtime::spawn_blocking(move || unsafe {
        MessageBoxW(std::ptr::null_mut(), message.as_ptr(), title.as_ptr(), MB_OK | MB_ICONERROR);
    });
}
