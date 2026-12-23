use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::OnceLock;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum InputEvent {
    KeyDown { vk: u32, repeat: bool },
    KeyUp { vk: u32 },
    MouseDown { button: String },
    MouseUp { button: String },
    MouseWheel { delta: i16 },
    MouseMove { nx: f64, ny: f64 },
    PrivacyTyping,
}

enum RawMsg {
    KeyDown(u32),
    #[cfg(target_os = "macos")]
    KeyRepeat(u32),
    KeyUp(u32),
    MouseDown(&'static str),
    #[cfg(any(target_os = "macos", windows))]
    OtherMouseDown,
    MouseUp(&'static str),
    MouseWheel(i16),
    MouseMove(f64, f64),
    #[cfg(windows)]
    PrivacyTyping,
}

// Updated by the macOS Option and Windows Alt hooks. Other platforms keep false.
static OPTION_HELD: AtomicBool = AtomicBool::new(false);

pub fn option_held() -> bool {
    OPTION_HELD.load(Ordering::Relaxed)
}

#[cfg(windows)]
pub use self::option_held as alt_held;

static HOOK_TX: OnceLock<mpsc::Sender<RawMsg>> = OnceLock::new();
static GLOBAL_ENABLED: AtomicBool = AtomicBool::new(true);
static PAUSED: AtomicBool = AtomicBool::new(false);
pub(super) static HOOK_READY: AtomicBool = AtomicBool::new(false);
static INPUT_GENERATION: AtomicU64 = AtomicU64::new(0);
static PASSWORD_PRIVACY_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn set_global_input_enabled(enabled: bool) {
    if GLOBAL_ENABLED.swap(enabled, Ordering::SeqCst) != enabled {
        INPUT_GENERATION.fetch_add(1, Ordering::Relaxed);
    }
}

pub fn set_paused(paused: bool) {
    if PAUSED.swap(paused, Ordering::SeqCst) != paused {
        INPUT_GENERATION.fetch_add(1, Ordering::Relaxed);
    }
}

pub fn password_privacy_active() -> bool {
    PASSWORD_PRIVACY_ACTIVE.load(Ordering::SeqCst)
}

pub fn set_password_privacy_active(active: bool) {
    if PASSWORD_PRIVACY_ACTIVE.swap(active, Ordering::SeqCst) != active {
        INPUT_GENERATION.fetch_add(1, Ordering::Relaxed);
    }
}

pub fn statistics_input_available() -> bool {
    HOOK_READY.load(Ordering::Relaxed)
        && GLOBAL_ENABLED.load(Ordering::Relaxed)
        && !PAUSED.load(Ordering::Relaxed)
        && !PASSWORD_PRIVACY_ACTIVE.load(Ordering::Relaxed)
        && super::permission::probe_permission_status().ready
}

pub fn start(app: AppHandle, initial_enabled: bool) {
    GLOBAL_ENABLED.store(initial_enabled, Ordering::SeqCst);
    let (tx, rx) = mpsc::channel::<RawMsg>();
    let _ = HOOK_TX.set(tx);

    // Consumer thread dispatches normalized events to the frontend without blocking OS hooks.
    let app_emit = app.clone();
    std::thread::spawn(move || {
        let mut last_move = Instant::now() - Duration::from_millis(100);
        let mut last_privacy_emit = Instant::now() - Duration::from_millis(500);
        let usage = app_emit.state::<crate::usage::Usage>();
        let state = app_emit.state::<crate::AppState>();
        let mut held_keys = std::collections::HashSet::new();
        let mut generation = INPUT_GENERATION.load(Ordering::Relaxed);
        while let Ok(msg) = rx.recv() {
            let current_generation = INPUT_GENERATION.load(Ordering::Relaxed);
            if current_generation != generation {
                held_keys.clear();
                generation = current_generation;
            }
            let first_press = match &msg {
                RawMsg::KeyDown(vk) => held_keys.insert(*vk),
                RawMsg::KeyUp(vk) => {
                    held_keys.remove(vk);
                    false
                }
                _ => false,
            };
            if !GLOBAL_ENABLED.load(Ordering::Relaxed) || PAUSED.load(Ordering::Relaxed) {
                continue;
            }
            if password_privacy_active() {
                if state.visuals_hidden() {
                    continue;
                }
                let is_typing = matches!(msg, RawMsg::KeyDown(_));
                #[cfg(target_os = "macos")]
                let is_typing = is_typing || matches!(msg, RawMsg::KeyRepeat(_));
                #[cfg(windows)]
                let is_typing = is_typing || matches!(msg, RawMsg::PrivacyTyping);
                if is_typing && last_privacy_emit.elapsed() >= Duration::from_millis(120) {
                    last_privacy_emit = Instant::now();
                    let _ = app_emit.emit_to("main", "taeng-input", InputEvent::PrivacyTyping);
                }
                continue;
            }
            // Fullscreen suppression affects visuals, not usage accounting.
            match &msg {
                RawMsg::KeyDown(_) if first_press => usage.count_input(true),
                RawMsg::MouseDown(_) => usage.count_input(false),
                #[cfg(any(target_os = "macos", windows))]
                RawMsg::OtherMouseDown => usage.count_input(false),
                _ => {}
            }
            if state.visuals_hidden() {
                continue;
            }
            match msg {
                #[cfg(windows)]
                RawMsg::PrivacyTyping => {}
                RawMsg::KeyDown(vk) => {
                    let _ = app_emit.emit_to("main", "taeng-input", InputEvent::KeyDown { vk, repeat: false });
                }
                #[cfg(target_os = "macos")]
                RawMsg::KeyRepeat(vk) => {
                    let _ = app_emit.emit_to("main", "taeng-input", InputEvent::KeyDown { vk, repeat: true });
                }
                RawMsg::KeyUp(vk) => {
                    let _ = app_emit.emit_to("main", "taeng-input", InputEvent::KeyUp { vk });
                }
                #[cfg(any(target_os = "macos", windows))]
                RawMsg::OtherMouseDown => {}
                RawMsg::MouseDown(btn) => {
                    let _ = app_emit.emit_to(
                        "main",
                        "taeng-input",
                        InputEvent::MouseDown {
                            button: btn.to_string(),
                        },
                    );
                }
                RawMsg::MouseUp(btn) => {
                    let _ = app_emit.emit_to(
                        "main",
                        "taeng-input",
                        InputEvent::MouseUp {
                            button: btn.to_string(),
                        },
                    );
                }
                RawMsg::MouseWheel(delta) => {
                    let _ = app_emit.emit_to("main", "taeng-input", InputEvent::MouseWheel { delta });
                }
                RawMsg::MouseMove(nx, ny) => {
                    if last_move.elapsed() >= Duration::from_millis(32) {
                        last_move = Instant::now();
                        let _ = app_emit.emit_to("main", "taeng-input", InputEvent::MouseMove { nx, ny });
                    }
                }
            }
        }
    });

    #[cfg(target_os = "macos")]
    {
        let app_for_modifiers = app.clone();
        std::thread::spawn(move || macos_impl::watch_option_key(app_for_modifiers));
        std::thread::spawn(move || macos_impl::run_loop(app));
    }
    #[cfg(windows)]
    {
        std::thread::spawn(move || windows_impl::watch_alt_key(app));
        std::thread::spawn(windows_impl::run_loop);
    }
}

#[cfg(target_os = "macos")]
mod macos_impl {
    use super::{
        super::mac_keycodes::{macos_keycode_to_vk, modifier_down},
        super::permission::probe_permission_status,
        RawMsg, GLOBAL_ENABLED, HOOK_TX, OPTION_HELD, PAUSED,
    };
    use std::ffi::c_void;
    use std::sync::atomic::{AtomicPtr, Ordering};
    use std::time::Duration;
    use tauri::{AppHandle, Emitter};

    type CGEventTapProxy = *mut c_void;
    type CGEventRef = *mut c_void;
    type CFMachPortRef = *mut c_void;
    type CFRunLoopSourceRef = *mut c_void;
    type CFRunLoopRef = *mut c_void;
    type CFStringRef = *const c_void;
    type CGEventType = u32;
    type CGEventMask = u64;
    type CGDirectDisplayID = u32;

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

    const K_CG_EVENT_LEFT_MOUSE_DOWN: u32 = 1;
    const K_CG_EVENT_LEFT_MOUSE_UP: u32 = 2;
    const K_CG_EVENT_RIGHT_MOUSE_DOWN: u32 = 3;
    const K_CG_EVENT_RIGHT_MOUSE_UP: u32 = 4;
    const K_CG_EVENT_MOUSE_MOVED: u32 = 5;
    const K_CG_EVENT_LEFT_MOUSE_DRAGGED: u32 = 6;
    const K_CG_EVENT_RIGHT_MOUSE_DRAGGED: u32 = 7;
    const K_CG_EVENT_KEY_DOWN: u32 = 10;
    const K_CG_EVENT_KEY_UP: u32 = 11;
    const K_CG_EVENT_FLAGS_CHANGED: u32 = 12;
    const K_CG_EVENT_SCROLL_WHEEL: u32 = 22;
    const K_CG_EVENT_OTHER_MOUSE_DOWN: u32 = 25;
    const K_CG_EVENT_OTHER_MOUSE_UP: u32 = 26;
    const K_CG_MOUSE_EVENT_BUTTON_NUMBER: u32 = 3;
    const K_CG_EVENT_TAP_DISABLED_BY_TIMEOUT: u32 = 0xFFFFFFFE;
    const K_CG_EVENT_TAP_DISABLED_BY_USER_INPUT: u32 = 0xFFFFFFFF;
    const K_CG_KEYBOARD_EVENT_AUTOREPEAT: u32 = 8;
    const K_CG_KEYBOARD_EVENT_KEYCODE: u32 = 9;
    const K_CG_SCROLL_WHEEL_EVENT_DELTA_AXIS_1: u32 = 11;
    const K_CG_SESSION_EVENT_TAP: u32 = 1;
    const K_CG_HEAD_INSERT_EVENT_TAP: u32 = 0;
    const K_CG_EVENT_TAP_OPTION_LISTEN_ONLY: u32 = 1;

    static TAP_PTR: AtomicPtr<c_void> = AtomicPtr::new(std::ptr::null_mut());

    type CGEventTapCallBack = extern "C" fn(
        proxy: CGEventTapProxy,
        event_type: CGEventType,
        event: CGEventRef,
        user_info: *mut c_void,
    ) -> CGEventRef;

    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventTapCreate(
            tap: u32,
            place: u32,
            options: u32,
            events_of_interest: CGEventMask,
            callback: CGEventTapCallBack,
            user_info: *mut c_void,
        ) -> CFMachPortRef;
        fn CGEventTapIsEnabled(tap: CFMachPortRef) -> bool;
        fn CGEventTapEnable(tap: CFMachPortRef, enable: bool);
        fn CGEventGetLocation(event: CGEventRef) -> CGPoint;
        fn CGEventGetIntegerValueField(event: CGEventRef, field: u32) -> i64;
        fn CGEventGetFlags(event: CGEventRef) -> u64;
        fn CGEventSourceFlagsState(state_id: i32) -> u64;
        fn CGMainDisplayID() -> CGDirectDisplayID;
        fn CGDisplayBounds(display: CGDirectDisplayID) -> CGRect;
    }

    #[link(name = "CoreFoundation", kind = "framework")]
    extern "C" {
        static kCFRunLoopCommonModes: CFStringRef;
        static kCFRunLoopDefaultMode: CFStringRef;
        fn CFMachPortCreateRunLoopSource(
            allocator: *const c_void,
            port: CFMachPortRef,
            order: isize,
        ) -> CFRunLoopSourceRef;
        fn CFMachPortInvalidate(port: CFMachPortRef);
        fn CFRunLoopGetCurrent() -> CFRunLoopRef;
        fn CFRunLoopAddSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
        fn CFRunLoopRemoveSource(rl: CFRunLoopRef, source: CFRunLoopSourceRef, mode: CFStringRef);
        fn CFRunLoopRunInMode(
            mode: CFStringRef,
            seconds: f64,
            return_after_source_handled: bool,
        ) -> i32;
        fn CFRelease(cf: *const c_void);
    }

    extern "C" fn tap_callback(
        _proxy: CGEventTapProxy,
        event_type: CGEventType,
        event: CGEventRef,
        _user_info: *mut c_void,
    ) -> CGEventRef {
        if event_type == K_CG_EVENT_TAP_DISABLED_BY_TIMEOUT
            || event_type == K_CG_EVENT_TAP_DISABLED_BY_USER_INPUT
        {
            let tap = TAP_PTR.load(Ordering::Acquire);
            if !tap.is_null() {
                unsafe { CGEventTapEnable(tap, true) };
            }
            return event;
        }
        if !GLOBAL_ENABLED.load(Ordering::Relaxed) || PAUSED.load(Ordering::Relaxed) {
            return event;
        }
        let Some(tx) = HOOK_TX.get() else {
            return event;
        };
        unsafe {
            match event_type {
                K_CG_EVENT_KEY_DOWN => {
                    crate::cursor::notify_key_down();
                    let kc = CGEventGetIntegerValueField(event, K_CG_KEYBOARD_EVENT_KEYCODE) as u16;
                    if let Some(vk) = macos_keycode_to_vk(kc) {
                        let repeat =
                            CGEventGetIntegerValueField(event, K_CG_KEYBOARD_EVENT_AUTOREPEAT) != 0;
                        let _ = tx.send(if repeat {
                            RawMsg::KeyRepeat(vk)
                        } else {
                            RawMsg::KeyDown(vk)
                        });
                    }
                }
                K_CG_EVENT_KEY_UP => {
                    let kc = CGEventGetIntegerValueField(event, K_CG_KEYBOARD_EVENT_KEYCODE) as u16;
                    if let Some(vk) = macos_keycode_to_vk(kc) {
                        let _ = tx.send(RawMsg::KeyUp(vk));
                    }
                }
                K_CG_EVENT_FLAGS_CHANGED => {
                    let kc = CGEventGetIntegerValueField(event, K_CG_KEYBOARD_EVENT_KEYCODE) as u16;
                    let flags = CGEventGetFlags(event);
                    if let (Some(vk), Some(down)) =
                        (macos_keycode_to_vk(kc), modifier_down(kc, flags))
                    {
                        let _ = tx.send(if down {
                            RawMsg::KeyDown(vk)
                        } else {
                            RawMsg::KeyUp(vk)
                        });
                    }
                }
                K_CG_EVENT_LEFT_MOUSE_DOWN => {
                    let _ = tx.send(RawMsg::MouseDown("left"));
                }
                K_CG_EVENT_LEFT_MOUSE_UP => {
                    let _ = tx.send(RawMsg::MouseUp("left"));
                }
                K_CG_EVENT_RIGHT_MOUSE_DOWN => {
                    let _ = tx.send(RawMsg::MouseDown("right"));
                }
                K_CG_EVENT_RIGHT_MOUSE_UP => {
                    let _ = tx.send(RawMsg::MouseUp("right"));
                }
                K_CG_EVENT_OTHER_MOUSE_DOWN => {
                    if CGEventGetIntegerValueField(event, K_CG_MOUSE_EVENT_BUTTON_NUMBER) == 2 {
                        let _ = tx.send(RawMsg::MouseDown("middle"));
                    } else {
                        let _ = tx.send(RawMsg::OtherMouseDown);
                    }
                }
                K_CG_EVENT_OTHER_MOUSE_UP => {
                    if CGEventGetIntegerValueField(event, K_CG_MOUSE_EVENT_BUTTON_NUMBER) == 2 {
                        let _ = tx.send(RawMsg::MouseUp("middle"));
                    }
                }
                K_CG_EVENT_SCROLL_WHEEL => {
                    let delta =
                        CGEventGetIntegerValueField(event, K_CG_SCROLL_WHEEL_EVENT_DELTA_AXIS_1);
                    let _ = tx.send(RawMsg::MouseWheel(delta.clamp(-120, 120) as i16));
                }
                K_CG_EVENT_MOUSE_MOVED
                | K_CG_EVENT_LEFT_MOUSE_DRAGGED
                | K_CG_EVENT_RIGHT_MOUSE_DRAGGED => {
                    let pt = CGEventGetLocation(event);
                    let bounds = CGDisplayBounds(CGMainDisplayID());
                    let w = bounds.size.width.max(1.0);
                    let h = bounds.size.height.max(1.0);
                    let nx = ((pt.x - bounds.origin.x) / w).clamp(0.0, 1.0);
                    let ny = ((pt.y - bounds.origin.y) / h).clamp(0.0, 1.0);
                    let _ = tx.send(RawMsg::MouseMove(nx, ny));
                }
                _ => {}
            }
        }
        event
    }

    pub fn watch_option_key(app: AppHandle) {
        const COMBINED_SESSION_STATE: i32 = 0;
        const OPTION_FLAG: u64 = 1 << 19;

        // Reading only the modifier mask keeps dragging independent of the
        // global input tap, including when it is paused or unauthorized.
        loop {
            let flags = unsafe { CGEventSourceFlagsState(COMBINED_SESSION_STATE) };
            let held = flags & OPTION_FLAG != 0;
            if OPTION_HELD.swap(held, Ordering::Relaxed) != held {
                crate::sync_click_through(&app);
            }
            std::thread::sleep(Duration::from_millis(24));
        }
    }

    pub fn run_loop(app: AppHandle) {
        let mask: CGEventMask = (1 << K_CG_EVENT_LEFT_MOUSE_DOWN)
            | (1 << K_CG_EVENT_LEFT_MOUSE_UP)
            | (1 << K_CG_EVENT_RIGHT_MOUSE_DOWN)
            | (1 << K_CG_EVENT_RIGHT_MOUSE_UP)
            | (1 << K_CG_EVENT_MOUSE_MOVED)
            | (1 << K_CG_EVENT_LEFT_MOUSE_DRAGGED)
            | (1 << K_CG_EVENT_RIGHT_MOUSE_DRAGGED)
            | (1 << K_CG_EVENT_KEY_DOWN)
            | (1 << K_CG_EVENT_KEY_UP)
            | (1 << K_CG_EVENT_FLAGS_CHANGED)
            | (1 << K_CG_EVENT_SCROLL_WHEEL)
            | (1 << K_CG_EVENT_OTHER_MOUSE_DOWN)
            | (1 << K_CG_EVENT_OTHER_MOUSE_UP);

        let mut last = None;
        let mut refresh = || {
            let status = probe_permission_status();
            let ready = status.ready;
            if last.as_ref() != Some(&status) {
                let _ = app.emit("taeng-permission-status", &status);
                last = Some(status);
            }
            ready
        };
        loop {
            let ready = refresh();

            if !GLOBAL_ENABLED.load(Ordering::Relaxed) || !ready {
                std::thread::sleep(Duration::from_millis(1200));
                continue;
            }

            let tap = unsafe {
                CGEventTapCreate(
                    K_CG_SESSION_EVENT_TAP,
                    K_CG_HEAD_INSERT_EVENT_TAP,
                    K_CG_EVENT_TAP_OPTION_LISTEN_ONLY,
                    mask,
                    tap_callback,
                    std::ptr::null_mut(),
                )
            };
            if tap.is_null() {
                std::thread::sleep(Duration::from_millis(1500));
                continue;
            }

            TAP_PTR.store(tap, Ordering::Release);
            unsafe {
                let source = CFMachPortCreateRunLoopSource(std::ptr::null(), tap, 0);
                let rl = CFRunLoopGetCurrent();
                CFRunLoopAddSource(rl, source, kCFRunLoopCommonModes);
                CGEventTapEnable(tap, true);
                super::HOOK_READY.store(CGEventTapIsEnabled(tap), Ordering::Relaxed);
                while GLOBAL_ENABLED.load(Ordering::Relaxed)
                    && refresh()
                    && CGEventTapIsEnabled(tap)
                {
                    CFRunLoopRunInMode(kCFRunLoopDefaultMode, 0.5, false);
                }
                super::HOOK_READY.store(false, Ordering::Relaxed);
                CGEventTapEnable(tap, false);
                TAP_PTR.store(std::ptr::null_mut(), Ordering::Release);
                CFRunLoopRemoveSource(rl, source, kCFRunLoopCommonModes);
                CFMachPortInvalidate(tap);
                CFRelease(source);
                CFRelease(tap);
            }
        }
    }
}

#[cfg(windows)]
mod windows_impl {
    use super::{RawMsg, GLOBAL_ENABLED, HOOK_TX, OPTION_HELD, PASSWORD_PRIVACY_ACTIVE, PAUSED};
    use std::cell::Cell;
    use std::ptr::{null, null_mut};
    use std::sync::atomic::Ordering;
    use std::time::Duration;
    use tauri::{AppHandle, Manager};
    use windows_sys::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_MENU, VK_RETURN};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetMessageW, GetSystemMetrics, SetWindowsHookExW,
        UnhookWindowsHookEx, HHOOK, KBDLLHOOKSTRUCT, LLKHF_EXTENDED, MSG, MSLLHOOKSTRUCT,
        SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
        WH_KEYBOARD_LL, WH_MOUSE_LL, WM_KEYDOWN, WM_KEYUP, WM_LBUTTONDOWN, WM_LBUTTONUP,
        WM_MBUTTONDOWN, WM_MBUTTONUP, WM_MOUSEMOVE, WM_MOUSEWHEEL, WM_RBUTTONDOWN, WM_RBUTTONUP,
        WM_SYSKEYDOWN, WM_SYSKEYUP, WM_XBUTTONDOWN,
    };

    thread_local! {
        static LAST_MOUSE_MOVE: Cell<Option<u32>> = const { Cell::new(None) };
    }

    pub(super) fn watch_alt_key(app: AppHandle) {
        // Reuse the existing modifier watcher even when the global input hook
        // is disabled. No extra timer or webview IPC on pointer movement.
        let mut last = None;
        loop {
            let held = unsafe { GetAsyncKeyState(i32::from(VK_MENU)) } < 0;
            let mut cursor = windows_sys::Win32::Foundation::POINT::default();
            let moved = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetCursorPos(&mut cursor) } != 0
                && last != Some((cursor.x, cursor.y));
            if moved {
                last = Some((cursor.x, cursor.y));
                if let Some(win) = app.get_webview_window("main") {
                    crate::platform::windows_display::track_point(&win, cursor);
                }
            }
            if OPTION_HELD.swap(held, Ordering::Relaxed) != held {
                let handle = app.clone();
                let _ = app.run_on_main_thread(move || crate::sync_click_through(&handle));
            }
            std::thread::sleep(Duration::from_millis(24));
        }
    }

    pub(super) fn run_loop() {
        loop {
            if GLOBAL_ENABLED.load(Ordering::Relaxed) {
                unsafe {
                    let module = GetModuleHandleW(null());
                    let keyboard =
                        SetWindowsHookExW(WH_KEYBOARD_LL, Some(keyboard_proc), module, 0);
                    let mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_proc), module, 0);
                    let status = if !keyboard.is_null() && !mouse.is_null() {
                        super::HOOK_READY.store(true, Ordering::Relaxed);
                        let mut message = MSG::default();
                        loop {
                            let status = GetMessageW(&mut message, null_mut(), 0, 0);
                            if status <= 0 {
                                break status;
                            }
                            DispatchMessageW(&message);
                        }
                    } else {
                        -1
                    };
                    super::HOOK_READY.store(false, Ordering::Relaxed);
                    unhook(keyboard);
                    unhook(mouse);
                    if status == 0 {
                        break;
                    }
                }
            }
            std::thread::sleep(Duration::from_secs(1));
        }
    }

    unsafe fn unhook(hook: HHOOK) {
        if !hook.is_null() {
            UnhookWindowsHookEx(hook);
        }
    }

    fn reactions_enabled() -> bool {
        GLOBAL_ENABLED.load(Ordering::Relaxed) && !PAUSED.load(Ordering::Relaxed)
    }

    unsafe extern "system" fn keyboard_proc(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
        if code == 0 && reactions_enabled() {
            let down = matches!(message as u32, WM_KEYDOWN | WM_SYSKEYDOWN);
            let up = matches!(message as u32, WM_KEYUP | WM_SYSKEYUP);
            if let Some(tx) = HOOK_TX.get() {
                if PASSWORD_PRIVACY_ACTIVE.load(Ordering::Relaxed) {
                    if down {
                        let _ = tx.send(RawMsg::PrivacyTyping);
                    }
                } else if down || up {
                    let key = &*(data as *const KBDLLHOOKSTRUCT);
                    let vk =
                        if key.vkCode == u32::from(VK_RETURN) && key.flags & LLKHF_EXTENDED != 0 {
                            0x10d
                        } else {
                            key.vkCode
                        };
                    let _ = tx.send(if down {
                        RawMsg::KeyDown(vk)
                    } else {
                        RawMsg::KeyUp(vk)
                    });
                }
            }
        }
        CallNextHookEx(null_mut(), code, message, data)
    }

    unsafe extern "system" fn mouse_proc(code: i32, message: WPARAM, data: LPARAM) -> LRESULT {
        if code == 0 && reactions_enabled() && !PASSWORD_PRIVACY_ACTIVE.load(Ordering::Relaxed) {
            if let Some(tx) = HOOK_TX.get() {
                let mouse = &*(data as *const MSLLHOOKSTRUCT);
                let event = match message as u32 {
                    WM_LBUTTONDOWN => Some(RawMsg::MouseDown("left")),
                    WM_LBUTTONUP => Some(RawMsg::MouseUp("left")),
                    WM_RBUTTONDOWN => Some(RawMsg::MouseDown("right")),
                    WM_RBUTTONUP => Some(RawMsg::MouseUp("right")),
                    WM_MBUTTONDOWN => Some(RawMsg::MouseDown("middle")),
                    WM_MBUTTONUP => Some(RawMsg::MouseUp("middle")),
                    WM_XBUTTONDOWN => Some(RawMsg::OtherMouseDown),
                    WM_MOUSEWHEEL => Some(RawMsg::MouseWheel((mouse.mouseData >> 16) as i16)),
                    WM_MOUSEMOVE if crate::render_status::needs_motion() => normalized_motion(mouse),
                    _ => None,
                };
                if let Some(event) = event {
                    let _ = tx.send(event);
                }
            }
        }
        CallNextHookEx(null_mut(), code, message, data)
    }

    unsafe fn normalized_motion(mouse: &MSLLHOOKSTRUCT) -> Option<RawMsg> {
        // Throttle before sending to avoid queueing every high-frequency pointer sample.
        LAST_MOUSE_MOVE.with(|last| {
            if last
                .get()
                .is_some_and(|time| mouse.time.wrapping_sub(time) < 24)
            {
                return None;
            }
            last.set(Some(mouse.time));
            let left = f64::from(GetSystemMetrics(SM_XVIRTUALSCREEN));
            let top = f64::from(GetSystemMetrics(SM_YVIRTUALSCREEN));
            let width = f64::from(GetSystemMetrics(SM_CXVIRTUALSCREEN).max(1));
            let height = f64::from(GetSystemMetrics(SM_CYVIRTUALSCREEN).max(1));
            let nx = ((f64::from(mouse.pt.x) - left) / width).clamp(0.0, 1.0);
            let ny = ((f64::from(mouse.pt.y) - top) / height).clamp(0.0, 1.0);
            Some(RawMsg::MouseMove(nx, ny))
        })
    }
}
