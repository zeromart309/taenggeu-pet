use crate::config::AppSettings;
use crate::input::input_hook;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub fn start_password_privacy_watcher(
    app: AppHandle,
    settings: Arc<Mutex<AppSettings>>,
    paused: Arc<AtomicBool>,
) {
    std::thread::spawn(move || {
        let mut active = false;
        let mut clear_streak: u8 = 0;

        loop {
            std::thread::sleep(Duration::from_millis(140));

            let enabled = !paused.load(Ordering::Relaxed)
                && settings
                    .lock()
                    .map(|s| s.privacy_password_guard)
                    .unwrap_or(true);

            if !enabled {
                if active {
                    active = false;
                    clear_streak = 0;
                    input_hook::set_password_privacy_active(false);
                    let _ = app.emit("taeng-privacy", false);
                }
                continue;
            }

            let is_pwd = detect_password_focus();
            if is_pwd {
                clear_streak = 0;
                if !active {
                    active = true;
                    input_hook::set_password_privacy_active(true);
                    let _ = app.emit("taeng-privacy", true);
                }
            } else if active {
                clear_streak = clear_streak.saturating_add(1);
                if clear_streak >= 2 {
                    active = false;
                    clear_streak = 0;
                    input_hook::set_password_privacy_active(false);
                    let _ = app.emit("taeng-privacy", false);
                }
            }
        }
    });
}

fn detect_password_focus() -> bool {
    #[cfg(target_os = "macos")]
    {
        #[link(name = "Carbon", kind = "framework")]
        extern "C" {
            fn IsSecureEventInputEnabled() -> u8;
        }
        let secure_input = unsafe { IsSecureEventInputEnabled() != 0 };
        if secure_input {
            return true;
        }
        return mac_ax::is_focused_ax_secure_field();
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

#[cfg(target_os = "macos")]
mod mac_ax {
    use std::ffi::c_void;
    use std::ptr;

    type AXUIElementRef = *const c_void;
    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementCopyAttributeValue(
            element: AXUIElementRef,
            attribute: CFStringRef,
            value: *mut CFTypeRef,
        ) -> i32;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        fn CFStringCreateWithBytes(
            alloc: *const c_void,
            bytes: *const u8,
            num_bytes: isize,
            encoding: u32,
            is_external_representation: u8,
        ) -> CFStringRef;
        fn CFStringGetCString(
            the_string: CFStringRef,
            buffer: *mut i8,
            buffer_size: isize,
            encoding: u32,
        ) -> u8;
        fn CFGetTypeID(cf: CFTypeRef) -> usize;
        fn CFStringGetTypeID() -> usize;
        fn CFRelease(cf: CFTypeRef);
    }

    const UTF8: u32 = 0x0800_0100;

    unsafe fn make_cfstr(s: &str) -> CFStringRef {
        CFStringCreateWithBytes(ptr::null(), s.as_ptr(), s.len() as isize, UTF8, 0)
    }

    unsafe fn read_cfstr(val: CFTypeRef) -> Option<String> {
        if val.is_null() || CFGetTypeID(val) != CFStringGetTypeID() {
            return None;
        }
        let mut buf = [0i8; 128];
        if CFStringGetCString(val as CFStringRef, buf.as_mut_ptr(), buf.len() as isize, UTF8) != 0 {
            let cstr = std::ffi::CStr::from_ptr(buf.as_ptr());
            return Some(cstr.to_string_lossy().into_owned());
        }
        None
    }

    pub fn is_focused_ax_secure_field() -> bool {
        unsafe {
            if !AXIsProcessTrusted() {
                return false;
            }
            let sys = AXUIElementCreateSystemWide();
            if sys.is_null() {
                return false;
            }
            let attr_focus = make_cfstr("AXFocusedUIElement");
            let mut focused: CFTypeRef = ptr::null();
            let err = AXUIElementCopyAttributeValue(sys, attr_focus, &mut focused);
            CFRelease(attr_focus);
            CFRelease(sys);
            if err != 0 || focused.is_null() {
                return false;
            }

            let attr_subrole = make_cfstr("AXSubrole");
            let mut subrole: CFTypeRef = ptr::null();
            let sub_err = AXUIElementCopyAttributeValue(focused, attr_subrole, &mut subrole);
            CFRelease(attr_subrole);
            let is_secure = if sub_err == 0 && !subrole.is_null() {
                let s = read_cfstr(subrole);
                CFRelease(subrole);
                s.as_deref() == Some("AXSecureTextField")
            } else {
                false
            };

            CFRelease(focused);
            is_secure
        }
    }
}
