use crate::config::AppSettings;
use crate::{
    apply_click_through_and_save, open_settings_window, open_workshop_window,
    toggle_pet_visibility, AppState,
};
use std::sync::{Mutex, OnceLock};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

#[derive(Clone)]
struct TrayHandles {
    show_hide: MenuItem<Wry>,
    click_through: CheckMenuItem<Wry>,
}

fn handles_store() -> &'static Mutex<Option<TrayHandles>> {
    static STORE: OnceLock<Mutex<Option<TrayHandles>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(None))
}

pub fn sync_tray_checks(app: &AppHandle) {
    let Some(h) = handles_store().lock().ok().and_then(|g| g.clone()) else {
        return;
    };
    let state = app.state::<AppState>();
    let settings = state
        .settings
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| AppSettings::default());
    let visible = app
        .get_webview_window("main")
        .and_then(|w| w.is_visible().ok())
        .unwrap_or(true);

    let _ = h.show_hide.set_text(if visible {
        "隐藏泰蛋"
    } else {
        "显示泰蛋"
    });
    let _ = h.click_through.set_checked(settings.click_through);
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let s = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| AppSettings::default());

    let show_hide = MenuItem::with_id(app, "tray_show_hide", "隐藏泰蛋", true, None::<&str>)?;
    let open_settings = MenuItem::with_id(app, "tray_open_settings", "设置", true, None::<&str>)?;
    let open_workshop =
        MenuItem::with_id(app, "tray_open_workshop", "皮肤工坊", true, None::<&str>)?;
    let click_through = CheckMenuItem::with_id(
        app,
        "tray_click_through",
        "鼠标穿透",
        true,
        s.click_through,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "tray_quit", "退出泰蛋", true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[
            &show_hide,
            &open_settings,
            &open_workshop,
            &click_through,
            &separator,
            &quit,
        ],
    )?;

    if let Ok(mut guard) = handles_store().lock() {
        *guard = Some(TrayHandles {
            show_hide,
            click_through,
        });
    }

    let icon = Image::from_bytes(include_bytes!("../icons/tray-icon-template.png"))?;

    let builder = TrayIconBuilder::with_id("taenggeu-tray");
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(icon);
    builder
        .tooltip("泰蛋")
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
            "tray_show_hide" => toggle_pet_visibility(app),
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
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;

    Ok(())
}
