use std::sync::atomic::{AtomicBool, Ordering};

static MOUSE_WAKE: AtomicBool = AtomicBool::new(true);

#[tauri::command]
pub fn set_mouse_wake(enabled: bool) {
    MOUSE_WAKE.store(enabled, Ordering::Relaxed);
}

#[cfg(windows)]
pub fn needs_motion() -> bool {
    use windows_sys::Win32::UI::{
        Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON},
        WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON},
    };
    // Keep drag velocity samples even when background motion is suppressed.
    MOUSE_WAKE.load(Ordering::Relaxed)
        || unsafe {
            let primary = if GetSystemMetrics(SM_SWAPBUTTON) == 0 {
                VK_LBUTTON
            } else {
                VK_RBUTTON
            };
            GetAsyncKeyState(i32::from(primary)) < 0
        }
}

// Only return a match bit. Never expose the foreground executable or title.
#[cfg(windows)]
fn foreground_matches(apps: &[String]) -> bool {
    use windows_sys::Win32::{
        Foundation::CloseHandle,
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
    };
    if apps.is_empty() {
        return false;
    }
    unsafe {
        let mut pid = 0;
        GetWindowThreadProcessId(GetForegroundWindow(), &mut pid);
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return false;
        }
        let mut path = [0u16; 1024];
        let mut len = path.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, 0, path.as_mut_ptr(), &mut len);
        CloseHandle(handle);
        ok != 0
            && String::from_utf16_lossy(&path[..len as usize])
                .rsplit('\\')
                .next()
                .is_some_and(|name| apps.iter().any(|app| name.eq_ignore_ascii_case(app)))
    }
}

#[tauri::command]
pub fn render_environment(apps: Vec<String>, version: bool) -> (bool, bool, bool, Option<String>) {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::{
            System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS},
            UI::WindowsAndMessaging::{GetSystemMetrics, SM_REMOTESESSION},
        };
        let mut power = SYSTEM_POWER_STATUS::default();
        (
            GetSystemPowerStatus(&mut power) != 0 && power.ACLineStatus == 0,
            GetSystemMetrics(SM_REMOTESESSION) != 0,
            foreground_matches(&apps),
            version.then(|| tauri::webview_version().ok()).flatten(),
        )
    }
    #[cfg(not(windows))]
    {
        let _ = (apps, version);
        (false, false, false, None)
    }
}
