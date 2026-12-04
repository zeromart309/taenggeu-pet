use crate::config::AppSettings;
use crate::{
    apply_click_through_and_save, apply_fps_cap_and_save, apply_global_input_and_save,
    apply_power_save_and_save, apply_preset_and_save, apply_privacy_guard_and_save,
    apply_render_mode_and_save, open_settings_window, open_workshop_window, reset_pet_position,
    toggle_pet_visibility, AppState,
};
use std::sync::{Mutex, OnceLock};
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, Wry};

#[derive(Clone)]
struct TrayHandles {
    show_hide: MenuItem<Wry>,
    click_through: CheckMenuItem<Wry>,
    global_input: CheckMenuItem<Wry>,
    privacy_guard: CheckMenuItem<Wry>,
    power_save: CheckMenuItem<Wry>,
    preset_fresh: CheckMenuItem<Wry>,
    preset_baked: CheckMenuItem<Wry>,
    mode_25d: CheckMenuItem<Wry>,
    mode_3d: CheckMenuItem<Wry>,
    fps_30: CheckMenuItem<Wry>,
    fps_60: CheckMenuItem<Wry>,
    #[cfg(windows)]
    autostart: CheckMenuItem<Wry>,
    check_updates: MenuItem<Wry>,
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
    let _ = h.global_input.set_checked(settings.global_input_enabled);
    let _ = h.privacy_guard.set_checked(settings.privacy_password_guard);
    let _ = h.power_save.set_checked(settings.power_save_fullscreen);
    let _ = h
        .preset_fresh
        .set_checked(settings.active_preset == "classic-fresh-taenggeu");
    let _ = h
        .preset_baked
        .set_checked(settings.active_preset == "baked-egg-official");
    let _ = h.mode_25d.set_checked(settings.render_mode != "3d");
    let _ = h.mode_3d.set_checked(settings.render_mode == "3d");
    let _ = h.fps_30.set_checked(settings.fps_cap == 30);
    let _ = h.fps_60.set_checked(settings.fps_cap == 60);
    #[cfg(windows)]
    let _ = h
        .autostart
        .set_checked(crate::win_autostart::is_autostart_enabled());
    if let Some(info) = crate::updater::get_cached_update_info() {
        let label = if info.has_update {
            format!("发现新版本 v{}（点击打开）", info.latest_version)
        } else {
            format!("检查更新（当前已是 v{}）", info.current_version)
        };
        let _ = h.check_updates.set_text(label);
    }
}

pub fn setup_tray(app: &AppHandle) -> tauri::Result<()> {
    let s = app
        .state::<AppState>()
        .settings
        .lock()
        .map(|g| g.clone())
        .unwrap_or_else(|_| AppSettings::default());

    let show_hide = MenuItem::with_id(app, "tray_show_hide", "隐藏泰蛋", true, None::<&str>)?;
    let open_settings = MenuItem::with_id(app, "tray_open_settings", "设置…", true, None::<&str>)?;
    let open_workshop = MenuItem::with_id(
        app,
        "tray_open_workshop",
        "打开泰蛋分块工坊...",
        true,
        None::<&str>,
    )?;
    let click_through = CheckMenuItem::with_id(
        app,
        "tray_click_through",
        "鼠标穿透窗口",
        true,
        s.click_through,
        None::<&str>,
    )?;
    let global_input = CheckMenuItem::with_id(
        app,
        "tray_global_input",
        "全局键鼠联动",
        true,
        s.global_input_enabled,
        None::<&str>,
    )?;
    let privacy_guard = CheckMenuItem::with_id(
        app,
        "tray_privacy_guard",
        "密码框防偷窥捂眼",
        true,
        s.privacy_password_guard,
        None::<&str>,
    )?;
    let power_save = CheckMenuItem::with_id(
        app,
        "tray_power_save",
        "全屏/游戏智能降耗",
        true,
        s.power_save_fullscreen,
        None::<&str>,
    )?;
    let open_perms = MenuItem::with_id(
        app,
        "tray_open_permissions",
        "检查/打开 macOS 输入权限...",
        true,
        None::<&str>,
    )?;

    let preset_fresh = CheckMenuItem::with_id(
        app,
        "preset_fresh",
        "常规水煮蛋",
        true,
        s.active_preset == "classic-fresh-taenggeu",
        None::<&str>,
    )?;
    let preset_baked = CheckMenuItem::with_id(
        app,
        "preset_baked",
        "墨镜烤蛋",
        true,
        s.active_preset == "baked-egg-official",
        None::<&str>,
    )?;
    let preset_menu = Submenu::with_items(
        app,
        "快速切换外观预设",
        true,
        &[&preset_fresh, &preset_baked],
    )?;

    let mode_25d = CheckMenuItem::with_id(
        app,
        "render_mode_25d",
        "2.5D 轻量平面（省电推荐）",
        true,
        s.render_mode != "3d",
        None::<&str>,
    )?;
    let mode_3d = CheckMenuItem::with_id(
        app,
        "render_mode_3d",
        "3D 立体模型",
        true,
        s.render_mode == "3d",
        None::<&str>,
    )?;
    let render_mode_menu = Submenu::with_items(app, "画面模式", true, &[&mode_25d, &mode_3d])?;

    let fps_30 = CheckMenuItem::with_id(
        app,
        "tray_fps_30",
        "30 fps",
        true,
        s.fps_cap == 30,
        None::<&str>,
    )?;
    let fps_60 = CheckMenuItem::with_id(
        app,
        "tray_fps_60",
        "60 fps",
        true,
        s.fps_cap == 60,
        None::<&str>,
    )?;
    let fps_menu = Submenu::with_items(app, "帧率上限", true, &[&fps_30, &fps_60])?;

    #[cfg(windows)]
    let autostart = CheckMenuItem::with_id(
        app,
        "tray_autostart",
        "开机自动启动",
        true,
        crate::win_autostart::is_autostart_enabled(),
        None::<&str>,
    )?;
    let check_updates = MenuItem::with_id(app, "tray_check_updates", "检查更新...", true, None::<&str>)?;
    let reset_pos = MenuItem::with_id(app, "tray_reset_pos", "重置桌面位置", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "tray_quit", "退出 TaenggeuPet", true, None::<&str>)?;

    let sep1 = PredefinedMenuItem::separator(app)?;
    let sep2 = PredefinedMenuItem::separator(app)?;
    let sep3 = PredefinedMenuItem::separator(app)?;

    #[cfg(windows)]
    let menu = Menu::with_items(
        app,
        &[
            &show_hide,
            &open_settings,
            &open_workshop,
            &preset_menu,
            &render_mode_menu,
            &fps_menu,
            &sep1,
            &global_input,
            &open_perms,
            &privacy_guard,
            &power_save,
            &sep2,
            &click_through,
            &autostart,
            &reset_pos,
            &check_updates,
            &sep3,
            &quit,
        ],
    )?;
    #[cfg(not(windows))]
    let menu = Menu::with_items(
        app,
        &[
            &show_hide,
            &open_settings,
            &open_workshop,
            &preset_menu,
            &render_mode_menu,
            &fps_menu,
            &sep1,
            &global_input,
            &open_perms,
            &privacy_guard,
            &power_save,
            &sep2,
            &click_through,
            &reset_pos,
            &check_updates,
            &sep3,
            &quit,
        ],
    )?;

    if let Ok(mut guard) = handles_store().lock() {
        *guard = Some(TrayHandles {
            show_hide: show_hide.clone(),
            click_through: click_through.clone(),
            global_input: global_input.clone(),
            privacy_guard: privacy_guard.clone(),
            power_save: power_save.clone(),
            preset_fresh: preset_fresh.clone(),
            preset_baked: preset_baked.clone(),
            mode_25d: mode_25d.clone(),
            mode_3d: mode_3d.clone(),
            fps_30,
            fps_60,
            #[cfg(windows)]
            autostart,
            check_updates,
        });
    }

    let icon = Image::from_bytes(include_bytes!("../icons/tray-icon-template.png"))?;

    let builder = TrayIconBuilder::with_id("taenggeu-tray");
    #[cfg(target_os = "macos")]
    let builder = builder.icon_templated(icon);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.icon(icon);
    builder
        .tooltip("TaenggeuPet · 泰蛋桌面伴侣")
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
            "tray_global_input" => {
                let next = !app
                    .state::<AppState>()
                    .settings
                    .lock()
                    .map(|s| s.global_input_enabled)
                    .unwrap_or(true);
                apply_global_input_and_save(app, next);
            }
            "tray_open_permissions" => {
                let _ = crate::input::permission::request_or_open_settings("input_monitoring");
            }
            "tray_privacy_guard" => {
                let next = !app
                    .state::<AppState>()
                    .settings
                    .lock()
                    .map(|s| s.privacy_password_guard)
                    .unwrap_or(true);
                apply_privacy_guard_and_save(app, next);
            }
            "tray_power_save" => {
                let next = !app
                    .state::<AppState>()
                    .settings
                    .lock()
                    .map(|s| s.power_save_fullscreen)
                    .unwrap_or(true);
                apply_power_save_and_save(app, next);
            }
            "preset_fresh" => apply_preset_and_save(app, "classic-fresh-taenggeu"),
            "preset_baked" => apply_preset_and_save(app, "baked-egg-official"),
            "render_mode_25d" => apply_render_mode_and_save(app, "2.5d"),
            "render_mode_3d" => apply_render_mode_and_save(app, "3d"),
            "tray_fps_30" => apply_fps_cap_and_save(app, 30),
            "tray_fps_60" => apply_fps_cap_and_save(app, 60),
            #[cfg(windows)]
            "tray_autostart" => {
                let next = !crate::win_autostart::is_autostart_enabled();
                let _ = crate::win_autostart::set_windows_autostart(next);
                sync_tray_checks(app);
            }
            "tray_check_updates" => {
                if let Some(info) = crate::updater::get_cached_update_info() {
                    if info.has_update {
                        open_external_url(&info.release_url);
                        return;
                    }
                }
                let app_handle = app.clone();
                tauri::async_runtime::spawn(async move {
                    let _ = crate::updater::check_for_updates(app_handle.clone()).await;
                    sync_tray_checks(&app_handle);
                });
            }
            "tray_reset_pos" => reset_pet_position(app),
            "tray_quit" => app.exit(0),
            _ => {}
        })
        .build(app)?;

    Ok(())
}

fn open_external_url(url: &str) {
    if !url.starts_with("https://") {
        return;
    }
    #[cfg(target_os = "macos")]
    let _ = std::process::Command::new("open").arg(url).spawn();
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        let _ = std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
    }
}
