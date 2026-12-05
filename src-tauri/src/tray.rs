use crate::locale::{current_locale, DesktopLabels};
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
    open_settings: MenuItem<Wry>,
    open_workshop: MenuItem<Wry>,
    quit: MenuItem<Wry>,
    show_hide: MenuItem<Wry>,
    click_through: CheckMenuItem<Wry>,
    cursor: CheckMenuItem<Wry>,
}

fn handles_store() -> &'static Mutex<Option<TrayHandles>> {
    static STORE: OnceLock<Mutex<Option<TrayHandles>>> = OnceLock::new();
    STORE.get_or_init(|| Mutex::new(None))
}

const TRAY_ID: &str = "taenggeu-tray";

fn pet_visible(app: &AppHandle) -> bool {
    app.get_webview_window("main")
        .and_then(|window| window.is_visible().ok())
        .unwrap_or(true)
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
    let _ = handles.open_settings.set_text(labels.settings);
    let _ = handles.open_workshop.set_text(labels.workshop);
    let _ = handles.click_through.set_text(labels.click_through);
    let _ = handles.cursor.set_text(labels.cursor);
    let _ = handles.quit.set_text(labels.quit);
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(labels.brand));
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
    let quit = MenuItem::with_id(app, "tray_quit", labels.quit, true, None::<&str>)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let menu = Menu::with_items(
        app,
        &[
            &show_hide,
            &open_settings,
            &open_workshop,
            &click_through,
            &cursor,
            &separator,
            &quit,
        ],
    )?;

    if let Ok(mut guard) = handles_store().lock() {
        *guard = Some(TrayHandles {
            open_settings,
            open_workshop,
            quit,
            show_hide,
            click_through,
            cursor,
        });
    }

    let icon = Image::from_bytes(include_bytes!("../icons/tray-icon-template.png"))?;

    let builder = TrayIconBuilder::with_id(TRAY_ID);
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(icon);
    builder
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
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;

    Ok(())
}
