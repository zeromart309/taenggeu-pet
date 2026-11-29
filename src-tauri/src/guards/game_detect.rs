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

pub fn start_fullscreen_power_watcher(
    app: AppHandle,
    settings: Arc<Mutex<AppSettings>>,
    paused: Arc<AtomicBool>,
) {
    std::thread::spawn(move || {
        let mut active = false;
        let mut last_reason: Option<String> = None;

        loop {
            std::thread::sleep(Duration::from_millis(1800));
            let enabled = !paused.load(Ordering::Relaxed)
                && settings
                    .lock()
                    .map(|s| s.power_save_fullscreen)
                    .unwrap_or(true);

            if !enabled {
                if active {
                    active = false;
                    last_reason = None;
                    let _ = app.emit(
                        "taeng-power-save",
                        PowerSavePayload {
                            active: false,
                            reason: None,
                        },
                    );
                }
                continue;
            }

            let detected = detect_fullscreen_frontmost();
            let is_fs = detected.is_some();
            if is_fs != active || detected != last_reason {
                active = is_fs;
                last_reason = detected.clone();
                let _ = app.emit(
                    "taeng-power-save",
                    PowerSavePayload {
                        active,
                        reason: last_reason.clone(),
                    },
                );
            }
        }
    });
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
    #[cfg(not(target_os = "macos"))]
    {
        None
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
