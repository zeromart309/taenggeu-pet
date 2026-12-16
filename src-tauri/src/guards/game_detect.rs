use crate::config::AppSettings;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PowerSavePayload {
    pub active: bool,
    pub reason: Option<String>,
}

#[derive(Default)]
struct FullscreenOptions {
    power_save: bool,
    hide: bool,
}

impl FullscreenOptions {
    fn read(settings: &Mutex<AppSettings>, paused: &AtomicBool) -> Self {
        let settings = settings.lock().unwrap_or_else(|error| error.into_inner());
        Self {
            power_save: settings.power_save_fullscreen && !paused.load(Ordering::Relaxed),
            hide: settings.hide_on_fullscreen,
        }
    }

    fn needs_detection(&self) -> bool {
        self.power_save || self.hide
    }

    fn effects(&self, detected: Option<String>) -> (Option<String>, bool) {
        let hidden = self.hide && detected.is_some();
        (detected.filter(|_| self.power_save), hidden)
    }
}

/// Reconcile fullscreen suppression on the main thread. The callback combines
/// it with current manual visibility intent and returns true once the desired
/// native visibility is applied. A failed operation is retried on the next poll.
pub fn start_fullscreen_power_watcher(
    app: AppHandle,
    settings: Arc<Mutex<AppSettings>>,
    paused: Arc<AtomicBool>,
    reconcile_visibility: impl Fn(&AppHandle, bool) -> bool + Send + Sync + 'static,
) {
    let reconcile_visibility = Arc::new(reconcile_visibility);
    std::thread::spawn(move || {
        let mut last_reason = None;
        let mut applied_hidden = Some(false);

        loop {
            std::thread::sleep(Duration::from_millis(1800));
            let options = FullscreenOptions::read(&settings, &paused);
            let greetings = settings.lock().unwrap_or_else(|e| e.into_inner()).greetings;
            let detected = (options.needs_detection() || greetings)
                .then(detect_fullscreen_frontmost)
                .flatten();
            let fullscreen = detected.is_some();
            if greetings {
                // Refresh even after the pet webview reloads during a game.
                let _ = app.emit("taeng-greeting-quiet", fullscreen);
            }
            let (reason, hidden) = options.effects(detected);
            crate::cursor::set_fullscreen_hidden(&app, hidden || reason.is_some());

            if reason != last_reason {
                let _ = app.emit(
                    "taeng-power-save",
                    PowerSavePayload {
                        active: reason.is_some(),
                        reason: reason.clone(),
                    },
                );
                last_reason = reason;
            }

            if applied_hidden == Some(hidden) {
                continue;
            }

            let (result_tx, result_rx) = std::sync::mpsc::sync_channel(1);
            let main_app = app.clone();
            let settings = settings.clone();
            let paused = paused.clone();
            let reconcile_visibility = reconcile_visibility.clone();
            if app
                .run_on_main_thread(move || {
                    // Settings and manual pause may have changed since the poll.
                    let hidden = fullscreen && FullscreenOptions::read(&settings, &paused).hide;
                    let applied = reconcile_visibility(&main_app, hidden).then_some(hidden);
                    let _ = result_tx.send(applied);
                })
                .is_ok()
            {
                applied_hidden = result_rx.recv_timeout(Duration::from_secs(3)).ok().flatten();
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::{AppSettings, AtomicBool, FullscreenOptions, Mutex};

    #[test]
    fn fullscreen_settings_are_independent() {
        for power_save in [false, true] {
            for hide in [false, true] {
                let options = FullscreenOptions { power_save, hide };
                assert_eq!(options.needs_detection(), power_save || hide);
                assert_eq!(
                    options.effects(Some("fullscreen".into())),
                    (power_save.then(|| "fullscreen".into()), hide)
                );
                assert_eq!(options.effects(None), (None, false));
            }
        }
    }

    #[test]
    fn pause_keeps_fullscreen_detection_ready_for_manual_show() {
        let settings = Mutex::new(AppSettings {
            power_save_fullscreen: true,
            hide_on_fullscreen: true,
            ..Default::default()
        });
        let options = FullscreenOptions::read(&settings, &AtomicBool::new(true));
        assert!(options.needs_detection());
        assert_eq!(options.effects(Some("fullscreen".into())), (None, true));
    }
}

fn detect_fullscreen_frontmost() -> Option<String> {
    #[cfg(target_os = "macos")]
    {
        use objc2::msg_send;
        use objc2::rc::autoreleasepool;
        use objc2::runtime::{AnyClass, AnyObject};
        use objc2_foundation::NSString;

        let (pid, app_name, bid) = autoreleasepool(|_| unsafe {
            let Some(cls) = AnyClass::get(c"NSWorkspace") else {
                return (0i32, String::new(), String::new());
            };
            let ws: *mut AnyObject = msg_send![cls, sharedWorkspace];
            if ws.is_null() {
                return (0, String::new(), String::new());
            }
            let front: *mut AnyObject = msg_send![ws, frontmostApplication];
            if front.is_null() {
                return (0, String::new(), String::new());
            }
            let pid: i32 = msg_send![front, processIdentifier];
            let bid_obj: *const NSString = msg_send![front, bundleIdentifier];
            let name_obj: *const NSString = msg_send![front, localizedName];
            let bid = if !bid_obj.is_null() {
                (*bid_obj).to_string()
            } else {
                String::new()
            };
            let name = if !name_obj.is_null() {
                (*name_obj).to_string()
            } else {
                String::new()
            };
            (pid, name, bid)
        });

        if pid <= 0 || bid == "com.taenggeu.pet" || bid == "com.apple.finder" {
            return None;
        }
        if mac_win::pid_has_fullscreen_window(pid) {
            return Some(if app_name.is_empty() { bid } else { app_name });
        }
        None
    }
    #[cfg(windows)]
    {
        win_fullscreen::detect()
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        None
    }
}

#[cfg(windows)]
mod win_fullscreen {
    use std::mem::size_of;
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::Graphics::Gdi::{
        GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
    };
    use windows_sys::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetDesktopWindow, GetForegroundWindow, GetShellWindow, GetWindowLongW,
        GetWindowRect, GetWindowThreadProcessId, IsIconic, IsWindowVisible, GWL_STYLE, WS_CAPTION,
    };

    pub(super) fn detect() -> Option<String> {
        unsafe {
            let window = GetForegroundWindow();
            if window.is_null()
                || window == GetDesktopWindow()
                || window == GetShellWindow()
                || IsWindowVisible(window) == 0
                || IsIconic(window) != 0
            {
                return None;
            }

            let mut pid = 0;
            if GetWindowThreadProcessId(window, &mut pid) == 0 || pid == std::process::id() {
                return None;
            }
            let mut class = [0u16; 128];
            let len = GetClassNameW(window, class.as_mut_ptr(), class.len() as i32);
            let class = String::from_utf16_lossy(&class[..len.max(0) as usize]);
            if matches!(
                class.as_str(),
                "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd"
            ) {
                return None;
            }

            let mut state = 0;
            if SHQueryUserNotificationState(&mut state) >= 0
                && state == QUNS_RUNNING_D3D_FULL_SCREEN
            {
                return Some("fullscreen".into());
            }

            let mut rect = RECT::default();
            let monitor = MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST);
            let mut info = MONITORINFO {
                cbSize: size_of::<MONITORINFO>() as u32,
                ..Default::default()
            };
            if monitor.is_null()
                || GetMonitorInfoW(monitor, &mut info) == 0
                || GetWindowRect(window, &mut rect) == 0
            {
                return None;
            }

            // A maximized decorated window can extend beyond the work area
            // with invisible resize borders. Exclude it before comparing bounds.
            let style = GetWindowLongW(window, GWL_STYLE) as u32;
            let bounds = info.rcMonitor;
            (style & WS_CAPTION != WS_CAPTION
                && rect.left <= bounds.left + 1
                && rect.top <= bounds.top + 1
                && rect.right >= bounds.right - 1
                && rect.bottom >= bounds.bottom - 1)
                .then(|| "fullscreen".into())
        }
    }
}

#[cfg(target_os = "macos")]
mod mac_win {
    use std::ffi::c_void;

    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGPoint {
        x: f64,
        y: f64,
    }
    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGSize {
        width: f64,
        height: f64,
    }
    #[repr(C)]
    #[derive(Copy, Clone)]
    struct CGRect {
        origin: CGPoint,
        size: CGSize,
    }

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGMainDisplayID() -> u32;
        fn CGDisplayBounds(display: u32) -> CGRect;
        fn CGWindowListCopyWindowInfo(option: u32, relative_to_window: u32) -> *const c_void;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFArrayGetCount(the_array: *const c_void) -> isize;
        fn CFArrayGetValueAtIndex(the_array: *const c_void, idx: isize) -> *const c_void;
        fn CFDictionaryGetValue(the_dict: *const c_void, key: *const c_void) -> *const c_void;
        fn CFStringCreateWithBytes(
            alloc: *const c_void,
            bytes: *const u8,
            num_bytes: isize,
            encoding: u32,
            is_external_representation: u8,
        ) -> *const c_void;
        fn CFNumberGetValue(number: *const c_void, the_type: isize, value_ptr: *mut c_void) -> bool;
        fn CFRelease(cf: *const c_void);
    }

    const K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY: u32 = 1 << 0;
    const K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS: u32 = 1 << 4;

    pub fn pid_has_fullscreen_window(target_pid: i32) -> bool {
        unsafe {
            let main_bounds = CGDisplayBounds(CGMainDisplayID());
            let list = CGWindowListCopyWindowInfo(
                K_CG_WINDOW_LIST_OPTION_ON_SCREEN_ONLY | K_CG_WINDOW_LIST_EXCLUDE_DESKTOP_ELEMENTS,
                0,
            );
            if list.is_null() {
                return false;
            }
            let k_pid = CFStringCreateWithBytes(
                std::ptr::null(),
                b"kCGWindowOwnerPID".as_ptr(),
                17,
                0x0800_0100,
                0,
            );
            let k_layer = CFStringCreateWithBytes(
                std::ptr::null(),
                b"kCGWindowLayer".as_ptr(),
                14,
                0x0800_0100,
                0,
            );
            let k_bounds = CFStringCreateWithBytes(
                std::ptr::null(),
                b"kCGWindowBounds".as_ptr(),
                15,
                0x0800_0100,
                0,
            );
            let k_w = CFStringCreateWithBytes(std::ptr::null(), b"Width".as_ptr(), 5, 0x0800_0100, 0);
            let k_h = CFStringCreateWithBytes(std::ptr::null(), b"Height".as_ptr(), 6, 0x0800_0100, 0);

            let count = CFArrayGetCount(list);
            let mut found = false;
            for i in 0..count {
                let dict = CFArrayGetValueAtIndex(list, i);
                if dict.is_null() {
                    continue;
                }
                let pid_ref = CFDictionaryGetValue(dict, k_pid);
                if pid_ref.is_null() {
                    continue;
                }
                let mut pid: i32 = 0;
                if !CFNumberGetValue(pid_ref, 3, (&mut pid as *mut i32).cast()) || pid != target_pid {
                    continue;
                }
                let layer_ref = CFDictionaryGetValue(dict, k_layer);
                let mut layer: i32 = 0;
                if !layer_ref.is_null() {
                    let _ = CFNumberGetValue(layer_ref, 3, (&mut layer as *mut i32).cast());
                }
                if layer != 0 {
                    continue;
                }
                let bounds_ref = CFDictionaryGetValue(dict, k_bounds);
                if bounds_ref.is_null() {
                    continue;
                }
                let w_ref = CFDictionaryGetValue(bounds_ref, k_w);
                let h_ref = CFDictionaryGetValue(bounds_ref, k_h);
                let mut w: f64 = 0.0;
                let mut h: f64 = 0.0;
                if !w_ref.is_null() && !h_ref.is_null() {
                    let _ = CFNumberGetValue(w_ref, 6, (&mut w as *mut f64).cast());
                    let _ = CFNumberGetValue(h_ref, 6, (&mut h as *mut f64).cast());
                    if w >= main_bounds.size.width - 2.0 && h >= main_bounds.size.height - 2.0 {
                        found = true;
                        break;
                    }
                }
            }

            CFRelease(k_pid);
            CFRelease(k_layer);
            CFRelease(k_bounds);
            CFRelease(k_w);
            CFRelease(k_h);
            CFRelease(list);
            found
        }
    }
}
