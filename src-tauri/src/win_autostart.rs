#[cfg(windows)]
pub use registry::{is_autostart_enabled, set_windows_autostart};

#[cfg(not(windows))]
pub fn is_autostart_enabled() -> bool {
    false
}

#[cfg(not(windows))]
pub fn set_windows_autostart(_enabled: bool) -> Result<(), String> {
    Ok(())
}

#[cfg(windows)]
mod registry {
    use std::{ffi::OsString, io, mem::size_of_val, os::windows::ffi::OsStrExt, ptr};
    use windows_sys::core::w;
    use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
    use windows_sys::Win32::System::Registry::{
        RegCloseKey, RegCreateKeyExW, RegDeleteValueW, RegGetValueW, RegOpenKeyExW, RegSetValueExW,
        HKEY, HKEY_CURRENT_USER, KEY_SET_VALUE, REG_OPTION_NON_VOLATILE, REG_SZ, RRF_RT_REG_SZ,
    };

    const RUN_KEY: *const u16 = w!(r"Software\Microsoft\Windows\CurrentVersion\Run");
    const VALUE_NAME: *const u16 = w!("TaenggeuPet");

    pub fn is_autostart_enabled() -> bool {
        let mut bytes = 0;
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                RUN_KEY,
                VALUE_NAME,
                RRF_RT_REG_SZ,
                ptr::null_mut(),
                ptr::null_mut(),
                &mut bytes,
            )
        };
        status == ERROR_SUCCESS && bytes > 2
    }

    pub fn set_windows_autostart(enabled: bool) -> Result<(), String> {
        let command = if enabled {
            let executable = std::env::current_exe().map_err(|err| err.to_string())?;
            let mut command = OsString::from("\"");
            command.push(executable);
            command.push("\"");
            Some(command.encode_wide().chain([0]).collect::<Vec<_>>())
        } else {
            None
        };

        let mut key: HKEY = ptr::null_mut();
        let status = unsafe {
            if enabled {
                RegCreateKeyExW(
                    HKEY_CURRENT_USER,
                    RUN_KEY,
                    0,
                    ptr::null(),
                    REG_OPTION_NON_VOLATILE,
                    KEY_SET_VALUE,
                    ptr::null(),
                    &mut key,
                    ptr::null_mut(),
                )
            } else {
                RegOpenKeyExW(HKEY_CURRENT_USER, RUN_KEY, 0, KEY_SET_VALUE, &mut key)
            }
        };
        if !enabled && status == ERROR_FILE_NOT_FOUND {
            return Ok(());
        }
        check_status(status)?;

        let status = unsafe {
            let status = match command.as_deref() {
                Some(command) => RegSetValueExW(
                    key,
                    VALUE_NAME,
                    0,
                    REG_SZ,
                    command.as_ptr().cast(),
                    size_of_val(command) as u32,
                ),
                None => RegDeleteValueW(key, VALUE_NAME),
            };
            RegCloseKey(key);
            status
        };
        if !enabled && status == ERROR_FILE_NOT_FOUND {
            return Ok(());
        }
        check_status(status)
    }

    fn check_status(status: u32) -> Result<(), String> {
        if status == ERROR_SUCCESS {
            Ok(())
        } else {
            Err(io::Error::from_raw_os_error(status as i32).to_string())
        }
    }
}
