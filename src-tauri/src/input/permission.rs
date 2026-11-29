use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PermissionStatus {
    pub input_monitoring: bool,
    pub accessibility: bool,
    pub ready: bool,
    pub platform: &'static str,
}

#[cfg(target_os = "macos")]
#[link(name = "CoreGraphics", kind = "framework")]
extern "C" {
    fn CGPreflightListenEventAccess() -> bool;
    fn CGRequestListenEventAccess() -> bool;
}

#[cfg(target_os = "macos")]
#[link(name = "ApplicationServices", kind = "framework")]
extern "C" {
    fn AXIsProcessTrusted() -> bool;
}

pub fn probe_permission_status() -> PermissionStatus {
    #[cfg(target_os = "macos")]
    unsafe {
        let input_monitoring = CGPreflightListenEventAccess();
        let accessibility = AXIsProcessTrusted();
        return PermissionStatus {
            input_monitoring,
            accessibility,
            ready: input_monitoring || accessibility,
            platform: "macos",
        };
    }
    #[cfg(not(target_os = "macos"))]
    {
        PermissionStatus {
            input_monitoring: true,
            accessibility: true,
            ready: true,
            platform: std::env::consts::OS,
        }
    }
}

pub fn request_or_open_settings(target: &str) -> PermissionStatus {
    #[cfg(target_os = "macos")]
    {
        if target == "input_monitoring" {
            unsafe {
                let _ = CGRequestListenEventAccess();
            }
        }
        let url = match target {
            "accessibility" => {
                "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility"
            }
            _ => "x-apple.systempreferences:com.apple.preference.security?Privacy_ListenEvent",
        };
        let _ = std::process::Command::new("open").arg(url).spawn();
    }
    let _ = target;
    probe_permission_status()
}
