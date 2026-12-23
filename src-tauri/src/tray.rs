use crate::locale::{current_locale, DesktopLabels};
#[cfg(windows)]
use crate::windows_elevation::restart_as_administrator;
use crate::{open_settings_page, open_settings_window, toggle_pet_visibility};
use tauri::image::Image;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, TrayIconBuilder, TrayIconEvent};
use tauri::AppHandle;

const TRAY_ID: &str = "taenggeu-tray";

pub fn sync_tray_language(app: &AppHandle, labels: &DesktopLabels) {
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(labels.brand));
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let labels = DesktopLabels::for_locale(current_locale(app));
    // Keep recovery controls available even if the main webview fails to boot.
    // petMain installs the same Menu instance used for the character popup.
    let settings = MenuItem::with_id(
        app,
        "tray_open_settings",
        labels.settings,
        true,
        None::<&str>,
    )?;
    let quit = MenuItem::with_id(app, "tray_quit", labels.quit, true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&settings, &quit])?;

    let icon = Image::from_bytes(include_bytes!("../icons/tray-icon-egg.png"))?;

    // AppKit reports individual clicks and consumes the second one if the menu opens.
    #[cfg(target_os = "macos")]
    let last_click = std::sync::Mutex::new(None::<std::time::Instant>);
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(icon)
        .tooltip(labels.brand)
        .menu(&menu)
        .show_menu_on_left_click(!cfg!(target_os = "macos"))
        .on_tray_icon_event(move |tray, event| {
            #[cfg(target_os = "macos")]
            let double = matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: tauri::tray::MouseButtonState::Down,
                    ..
                }
            ) && last_click.lock().is_ok_and(|mut last| {
                let now = std::time::Instant::now();
                if last.take().is_some_and(|then| {
                    now.duration_since(then).as_secs_f64()
                        <= objc2_app_kit::NSEvent::doubleClickInterval()
                }) {
                    true
                } else {
                    *last = Some(now);
                    false
                }
            });
            #[cfg(not(target_os = "macos"))]
            let double = matches!(
                event,
                TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                }
            );
            if double {
                let app = tray.app_handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let _ = open_settings_page(&app, true);
                });
            }
        })
        // Tauri routes menu IDs globally, including context menu selections.
        // Lifecycle and visibility must work even while the webview is hidden.
        .on_menu_event(|app, event| match event.id().as_ref() {
            "tray_show_hide" => {
                if let Err(error) = toggle_pet_visibility(app.clone()) {
                    eprintln!("Toggle pet visibility: {error}");
                }
            }
            "tray_open_settings" => {
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let _ = open_settings_window(&app);
                });
            }
            "tray_check_updates" => {
                let app = app.clone();
                tauri::async_runtime::spawn_blocking(move || {
                    if let Err(error) = crate::open_settings_for_update(&app) {
                        eprintln!("Open update settings: {error}");
                    }
                });
            }
            id @ ("tray_restart" | "tray_quit") => {
                if let Err(error) = crate::finish_app(app, id == "tray_restart") {
                    eprintln!("Finish pet: {error}");
                }
            }
            #[cfg(windows)]
            "tray_restart_as_administrator"
                if crate::windows_elevation::windows_elevation_status().can_restart() =>
            {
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
        Locale::English => {
            "TaenggeuPet could not restart as administrator. The current instance is still running."
        }
        Locale::Korean => {
            "탱그를 관리자 권한으로 다시 시작할 수 없습니다. 현재 앱은 계속 실행됩니다."
        }
        Locale::Japanese => {
            "TaenggeuPet を管理者として再起動できませんでした。現在のアプリは引き続き実行中です。"
        }
    };
    let title: Vec<_> = title.encode_utf16().chain([0]).collect();
    let message: Vec<_> = message.encode_utf16().chain([0]).collect();
    tauri::async_runtime::spawn_blocking(move || unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            message.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    });
}
