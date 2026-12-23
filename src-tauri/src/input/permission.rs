use serde::Serialize;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PermissionStatus {
    pub input_monitoring: bool,
    pub accessibility: bool,
    #[cfg(target_os = "macos")]
    pub bundled: bool,
    #[cfg(target_os = "macos")]
    pub asked_input: bool,
    #[cfg(target_os = "macos")]
    pub asked_ax: bool,
    pub hook_active: bool,
    pub ready: bool,
    pub platform: &'static str,
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightListenEventAccess() -> bool;
    fn pet_request_listen();
    fn pet_open_privacy(input: bool) -> bool;
}

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn pet_is_bundled() -> bool;
    fn pet_request_accessibility();
    fn AXIsProcessTrusted() -> bool;
}

// AXIsProcessTrusted can insert a disabled Accessibility entry. On macOS 26
// this can suppress the separate ListenEvent prompt. AX grants include
// listening, so defer AX probes until listening works or AX was requested.
#[cfg(target_os = "macos")]
pub fn accessibility_trusted() -> bool {
    unsafe {
        (ASKED_AX.load(Ordering::Relaxed) || CGPreflightListenEventAccess()) && AXIsProcessTrusted()
    }
}

pub fn probe_permission_status() -> PermissionStatus {
    #[cfg(target_os = "macos")]
    unsafe {
        let input_monitoring = CGPreflightListenEventAccess();
        let accessibility = accessibility_trusted();
        return PermissionStatus {
            input_monitoring,
            accessibility,
            bundled: pet_is_bundled(),
            asked_input: ASKED_INPUT.load(Ordering::Relaxed),
            asked_ax: ASKED_AX.load(Ordering::Relaxed),
            hook_active: super::input_hook::HOOK_READY.load(Ordering::Relaxed),
            ready: input_monitoring || accessibility,
            platform: "macos",
        };
    }
    #[cfg(not(target_os = "macos"))]
    {
        PermissionStatus {
            input_monitoring: true,
            accessibility: true,
            hook_active: super::input_hook::HOOK_READY.load(Ordering::Relaxed),
            ready: true,
            platform: std::env::consts::OS,
        }
    }
}

#[cfg(target_os = "macos")]
use std::sync::atomic::AtomicBool;
use std::sync::atomic::Ordering;
#[cfg(target_os = "macos")]
static ASKED_INPUT: AtomicBool = AtomicBool::new(false);
#[cfg(target_os = "macos")]
static ASKED_AX: AtomicBool = AtomicBool::new(false);

pub fn request_or_open_settings(target: &str) -> Result<PermissionStatus, String> {
    #[cfg(target_os = "macos")]
    {
        let status = probe_permission_status();
        if !status.bundled {
            return Err("Launch the packaged app using Finder".into());
        }
        let (allowed, asked, input) = match target {
            "input_monitoring" => (status.ready, &ASKED_INPUT, true),
            "accessibility" => (status.accessibility, &ASKED_AX, false),
            _ => return Err("Unknown permission".into()),
        };
        // Share the first request across both windows. A denied request often
        // returns silently on macOS, so subsequent clicks open the exact pane.
        if allowed || asked.swap(true, Ordering::Relaxed) {
            if !unsafe { pet_open_privacy(input) } {
                return Err("Cannot open System Settings".into());
            }
        } else if input {
            unsafe {
                pet_request_listen();
            }
        } else {
            unsafe {
                pet_request_accessibility();
            }
        }
    }
    let _ = target;
    Ok(probe_permission_status())
}
