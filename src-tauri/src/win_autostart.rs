#[cfg(windows)]
pub use registry::{is_autostart_enabled, repair_existing, set_windows_autostart};

#[cfg(not(windows))]
pub fn is_autostart_enabled() -> Result<bool, String> {
    Ok(false)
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

    fn read_command() -> Result<Option<Vec<u16>>, String> {
        let mut value = vec![0u16; 32768];
        let mut bytes = size_of_val(value.as_slice()) as u32;
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                RUN_KEY,
                VALUE_NAME,
                RRF_RT_REG_SZ,
                ptr::null_mut(),
                value.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        if status == ERROR_FILE_NOT_FOUND {
            return Ok(None);
        }
        check_status(status)?;
        value.truncate(bytes as usize / 2);
        Ok((value.len() > 1).then_some(value))
    }

    pub fn is_autostart_enabled() -> Result<bool, String> {
        Ok(read_command()?.is_some())
    }

    pub fn repair_existing() -> Result<(), String> {
        if !cfg!(debug_assertions) {
            write_command(true, true)?;
        }
        Ok(())
    }

    pub fn set_windows_autostart(enabled: bool) -> Result<(), String> {
        write_command(enabled, false)
    }

    fn write_command(enabled: bool, repair: bool) -> Result<(), String> {
        let command = if enabled {
            let executable = std::env::current_exe().map_err(|err| err.to_string())?;
            let mut command = OsString::from("\"");
            command.push(executable);
            command.push("\"");
            Some(command.encode_wide().chain([0]).collect::<Vec<_>>())
        } else {
            None
        };

        if repair {
            let Some(old) = read_command()? else {
                return Ok(());
            };
            let path = String::from_utf16_lossy(&old[..old.len() - 1]);
            if command.as_ref() == Some(&old) || !super::is_startup_path(&path) {
                return Ok(());
            }
        }
        let mut key: HKEY = ptr::null_mut();
        let status = unsafe {
            if enabled && !repair {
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

#[cfg(any(windows, test))]
fn is_startup_path(command: &str) -> bool {
    let path = command
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .unwrap_or(command);
    !path.contains(['"', '\0'])
        && path.to_ascii_lowercase().ends_with(".exe")
        && (path.as_bytes().get(1..3) == Some(b":\\") || path.starts_with(r"\\"))
}

#[test]
fn only_repair_existing_executable_commands() {
    assert!(is_startup_path(r#""C:\My Pet\泰蛋.exe""#));
    assert!(is_startup_path(r"D:\pet.EXE"));
    for invalid in ["", "pet.exe", r#""C:\pet.exe" --admin"#, "disabled"] {
        assert!(!is_startup_path(invalid));
    }
}
