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
        #[cfg(target_os = "macos")]
        let mut ax_probe = mac_ax::Probe::start();
        #[cfg(windows)]
        let mut uia_probe = win_uia::Probe::start();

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
                    crate::cursor::set_privacy_hidden(&app, false);
                    let _ = app.emit("taeng-privacy", false);
                }
                continue;
            }

            #[cfg(target_os = "macos")]
            let is_pwd = secure_event_input_enabled() || ax_probe.is_secure();
            #[cfg(windows)]
            let is_pwd = uia_probe.is_secure();
            #[cfg(not(any(target_os = "macos", windows)))]
            let is_pwd = false;
            if is_pwd {
                clear_streak = 0;
                if !active {
                    active = true;
                    input_hook::set_password_privacy_active(true);
                    crate::cursor::set_privacy_hidden(&app, true);
                    let _ = app.emit("taeng-privacy", true);
                }
            } else if active {
                clear_streak = clear_streak.saturating_add(1);
                if clear_streak >= 2 {
                    active = false;
                    clear_streak = 0;
                    input_hook::set_password_privacy_active(false);
                    crate::cursor::set_privacy_hidden(&app, false);
                    let _ = app.emit("taeng-privacy", false);
                }
            }
        }
    });
}

#[cfg(windows)]
mod win_uia {
    use std::sync::mpsc::{self, Receiver, SyncSender};
    use std::time::{Duration, Instant};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoUninitialize, CLSCTX_INPROC_SERVER,
        COINIT_MULTITHREADED,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationCacheRequest, UIA_IsPasswordPropertyId,
    };

    const INITIAL_BACKOFF: Duration = Duration::from_millis(280);
    const MAX_BACKOFF: Duration = Duration::from_secs(4);
    const SLOW_PROBE: Duration = Duration::from_millis(100);
    const SAMPLE_LIFETIME: Duration = Duration::from_millis(560);

    struct ComApartment;

    impl Drop for ComApartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }

    pub(super) struct Probe {
        request: SyncSender<()>,
        response: Receiver<(bool, Instant)>,
        last_sample: Option<(bool, Instant)>,
    }

    impl Probe {
        pub(super) fn start() -> Self {
            let (request, pending) = mpsc::sync_channel(0);
            let (completed, response) = mpsc::channel();
            std::thread::spawn(move || {
                // UIA providers can block. Keep COM calls off the watcher and
                // drop poll requests while the worker is busy or backing off.
                if unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_err() {
                    return;
                }
                let _com = ComApartment;
                let mut automation = None;
                let mut backoff = INITIAL_BACKOFF;
                while pending.recv().is_ok() {
                    let start = Instant::now();
                    let sample = unsafe {
                        if automation.is_none() {
                            automation = create_probe().ok();
                        }
                        automation.as_ref().and_then(|(uia, cache)| {
                            let focused = uia.GetFocusedElementBuildCache(cache).ok()?;
                            focused.CachedIsPassword().ok().map(|value| value.as_bool())
                        })
                    };
                    if let Some(secure) = sample {
                        if completed.send((secure, start)).is_err() {
                            break;
                        }
                    }
                    if sample.is_none() || start.elapsed() >= SLOW_PROBE {
                        std::thread::sleep(backoff);
                        backoff = (backoff * 2).min(MAX_BACKOFF);
                    } else {
                        backoff = INITIAL_BACKOFF;
                    }
                }
            });
            Self {
                request,
                response,
                last_sample: None,
            }
        }

        pub(super) fn is_secure(&mut self) -> bool {
            while let Ok(sample) = self.response.try_recv() {
                self.last_sample = Some(sample);
            }
            let _ = self.request.try_send(());
            self.last_sample
                .is_some_and(|(secure, start)| secure && start.elapsed() < SAMPLE_LIFETIME)
        }
    }

    unsafe fn create_probe() -> windows::core::Result<(IUIAutomation, IUIAutomationCacheRequest)> {
        let uia: IUIAutomation = CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER)?;
        let cache = uia.CreateCacheRequest()?;
        cache.AddProperty(UIA_IsPasswordPropertyId)?;
        Ok((uia, cache))
    }
}

#[cfg(target_os = "macos")]
fn secure_event_input_enabled() -> bool {
    #[link(name = "Carbon", kind = "framework")]
    extern "C" {
        fn IsSecureEventInputEnabled() -> u8;
    }
    unsafe { IsSecureEventInputEnabled() != 0 }
}

#[cfg(target_os = "macos")]
mod mac_ax {
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::mpsc::{self, Receiver, SyncSender};
    use std::time::{Duration, Instant};

    type AXUIElementRef = *const c_void;
    type CFTypeRef = *const c_void;
    type CFStringRef = *const c_void;

    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrusted() -> bool;
        fn AXUIElementCreateSystemWide() -> AXUIElementRef;
        fn AXUIElementSetMessagingTimeout(element: AXUIElementRef, seconds: f32) -> i32;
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

    const AX_TIMEOUT_SECS: f32 = 0.05;
    const SLOW_PROBE: Duration = Duration::from_millis(45);
    const SAMPLE_LIFETIME: Duration = Duration::from_millis(500);
    const INITIAL_BACKOFF: Duration = Duration::from_millis(250);
    const MAX_BACKOFF: Duration = Duration::from_secs(4);
    const AX_ERROR_ATTRIBUTE_UNSUPPORTED: i32 = -25205;
    const AX_ERROR_NO_VALUE: i32 = -25212;

    pub(super) struct Probe {
        request: SyncSender<()>,
        response: Receiver<(bool, Instant)>,
        last_sample: Option<(bool, Instant)>,
    }

    impl Probe {
        pub(super) fn start() -> Self {
            // Keep cross-process AX calls off the watcher. A stalled call occupies
            // at most this worker, and the zero-capacity channel drops new requests.
            let (request, pending) = mpsc::sync_channel(0);
            let (completed, response) = mpsc::channel();
            std::thread::spawn(move || {
                let mut backoff = INITIAL_BACKOFF;
                while pending.recv().is_ok() {
                    let start = Instant::now();
                    let result = is_focused_ax_secure_field();
                    if completed.send((result.unwrap_or(false), start)).is_err() {
                        break;
                    }
                    if result.is_err() || start.elapsed() >= SLOW_PROBE {
                        std::thread::sleep(backoff);
                        backoff = (backoff * 2).min(MAX_BACKOFF);
                    } else {
                        backoff = INITIAL_BACKOFF;
                    }
                }
            });
            Self {
                request,
                response,
                last_sample: None,
            }
        }

        pub(super) fn is_secure(&mut self) -> bool {
            if let Ok(sample) = self.response.try_recv() {
                self.last_sample = Some(sample);
            }
            let _ = self.request.try_send(());
            self.last_sample
                .is_some_and(|(secure, start)| secure && start.elapsed() < SAMPLE_LIFETIME)
        }
    }

    unsafe fn make_cfstr(s: &str) -> CFStringRef {
        CFStringCreateWithBytes(ptr::null(), s.as_ptr(), s.len() as isize, UTF8, 0)
    }

    unsafe fn read_cfstr(val: CFTypeRef) -> Option<String> {
        if val.is_null() || CFGetTypeID(val) != CFStringGetTypeID() {
            return None;
        }
        let mut buf = [0i8; 128];
        if CFStringGetCString(
            val as CFStringRef,
            buf.as_mut_ptr(),
            buf.len() as isize,
            UTF8,
        ) != 0
        {
            let cstr = std::ffi::CStr::from_ptr(buf.as_ptr());
            return Some(cstr.to_string_lossy().into_owned());
        }
        None
    }

    unsafe fn copy_attribute(element: AXUIElementRef, name: &str) -> Result<Option<CFTypeRef>, ()> {
        if AXUIElementSetMessagingTimeout(element, AX_TIMEOUT_SECS) != 0 {
            return Err(());
        }
        let attribute = make_cfstr(name);
        if attribute.is_null() {
            return Err(());
        }
        let mut value = ptr::null();
        let error = AXUIElementCopyAttributeValue(element, attribute, &mut value);
        CFRelease(attribute);
        match error {
            0 => Ok((!value.is_null()).then_some(value)),
            AX_ERROR_ATTRIBUTE_UNSUPPORTED | AX_ERROR_NO_VALUE => Ok(None),
            _ => Err(()),
        }
    }

    fn is_focused_ax_secure_field() -> Result<bool, ()> {
        unsafe {
            if !AXIsProcessTrusted() {
                return Ok(false);
            }
            let system = AXUIElementCreateSystemWide();
            if system.is_null() {
                return Err(());
            }
            let focus = copy_attribute(system, "AXFocusedUIElement");
            CFRelease(system);
            let Some(focused) = focus? else {
                return Ok(false);
            };

            let subrole = copy_attribute(focused, "AXSubrole");
            CFRelease(focused);
            let Some(subrole) = subrole? else {
                return Ok(false);
            };
            let secure = read_cfstr(subrole).as_deref() == Some("AXSecureTextField");
            CFRelease(subrole);
            Ok(secure)
        }
    }
}
