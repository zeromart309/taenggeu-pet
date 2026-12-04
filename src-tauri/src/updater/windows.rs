use super::{
    emit, fetch, https_url, is_windows_x64_installer, powershell, safe_filename, verify_sha256,
    AppHandle, TempDownload, UpdateInfo,
};
use std::{
    ffi::{OsStr, OsString},
    fs, io,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
        fs::OpenOptionsExt,
        process::CommandExt,
    },
    path::PathBuf,
    process::Stdio,
    ptr,
};
use windows_sys::Win32::{
    Foundation::{
        CloseHandle, GetLastError, LocalFree, ERROR_ALREADY_EXISTS, HANDLE, WAIT_OBJECT_0,
        WAIT_TIMEOUT,
    },
    Security::{
        Authorization::ConvertStringSecurityDescriptorToSecurityDescriptorW,
        Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG},
        GetTokenInformation, TokenElevation, SECURITY_ATTRIBUTES, TOKEN_ELEVATION, TOKEN_QUERY,
    },
    System::{
        Registry::{
            RegGetValueW, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
            RRF_SUBKEY_WOW6432KEY, RRF_SUBKEY_WOW6464KEY,
        },
        SystemInformation::GetSystemDirectoryW,
        Threading::{CreateEventW, GetCurrentProcess, OpenProcessToken, WaitForSingleObject},
    },
};

fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
    value.as_ref().encode_wide().chain([0]).collect()
}

pub(super) fn powershell_path() -> Result<PathBuf, String> {
    let mut buffer = [0; 32768];
    let length = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), buffer.len() as u32) } as usize;
    if length == 0 || length >= buffer.len() {
        return Err("Could not locate Windows PowerShell".into());
    }
    Ok(PathBuf::from(OsString::from_wide(&buffer[..length]))
        .join(r"WindowsPowerShell\v1.0\powershell.exe"))
}

pub(super) fn installed_executable() -> Result<PathBuf, String> {
    let executable =
        std::env::current_exe().map_err(|err| format!("Locating TaenggeuPet: {err}"))?;
    let uninstaller = executable.with_file_name("uninstall.exe");
    let install_error = || "No matching Windows NSIS installation was found".to_owned();
    let canonical_uninstaller = uninstaller.canonicalize().map_err(|_| install_error())?;
    let canonical_executable = executable.canonicalize().map_err(|_| install_error())?;

    // Tauri's NSIS installer registers its uninstaller under the product name.
    let key = wide(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\TaenggeuPet");
    let name = wide("UninstallString");
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        for view in [RRF_SUBKEY_WOW6464KEY, RRF_SUBKEY_WOW6432KEY] {
            let mut buffer = [0_u16; 32768];
            let mut size = std::mem::size_of_val(&buffer) as u32;
            let result = unsafe {
                RegGetValueW(
                    hive,
                    key.as_ptr(),
                    name.as_ptr(),
                    RRF_RT_REG_SZ | view,
                    ptr::null_mut(),
                    buffer.as_mut_ptr().cast(),
                    &mut size,
                )
            };
            if result != 0 || size < 2 {
                continue;
            }
            let value = &buffer[..size as usize / 2 - 1];
            let value = value
                .strip_prefix(&[b'"' as u16])
                .and_then(|body| body.strip_suffix(&[b'"' as u16]))
                .unwrap_or(value);
            let registered = PathBuf::from(OsString::from_wide(value));
            if registered
                .canonicalize()
                .is_ok_and(|path| path == canonical_uninstaller)
                && canonical_uninstaller.parent() == canonical_executable.parent()
                && executable
                    .file_name()
                    .is_some_and(|name| name.eq_ignore_ascii_case("TaenggeuPet.exe"))
            {
                return Ok(executable);
            }
        }
    }
    Err(install_error())
}

struct Handle(HANDLE);

impl Drop for Handle {
    fn drop(&mut self) {
        unsafe { CloseHandle(self.0) };
    }
}

fn require_normal_privileges() -> Result<(), String> {
    let mut token = ptr::null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) } == 0 {
        return Err(format!(
            "Opening update launcher token: {}",
            io::Error::last_os_error()
        ));
    }
    let token = Handle(token);
    let mut elevation = TOKEN_ELEVATION::default();
    let mut length = 0;
    if unsafe {
        GetTokenInformation(
            token.0,
            TokenElevation,
            (&mut elevation as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut length,
        )
    } == 0
    {
        return Err(format!(
            "Checking update launcher privileges: {}",
            io::Error::last_os_error()
        ));
    }
    if elevation.TokenIsElevated != 0 {
        return Err("Open TaenggeuPet without administrator privileges before updating".into());
    }
    Ok(())
}

fn ready_event() -> Result<(String, Handle), String> {
    let mut bytes = [0_u8; 16];
    if unsafe {
        BCryptGenRandom(
            ptr::null_mut(),
            bytes.as_mut_ptr(),
            bytes.len() as u32,
            BCRYPT_USE_SYSTEM_PREFERRED_RNG,
        )
    } != 0
    {
        return Err("Could not generate the installer handshake nonce".into());
    }
    let nonce: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    let event_name = wide(format!(r"Local\TaenggeuPet.UpdateReady.{nonce}"));
    // Creator and SYSTEM can manage the event. An installer elevated using
    // another administrator account only needs EVENT_MODIFY_STATE.
    let sddl = wide("D:P(A;;GA;;;SY)(A;;GA;;;OW)(A;;0x0002;;;BA)");
    let mut descriptor = ptr::null_mut();
    if unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(
            sddl.as_ptr(),
            1,
            &mut descriptor,
            ptr::null_mut(),
        )
    } == 0
    {
        return Err(format!(
            "Creating update handshake permissions: {}",
            io::Error::last_os_error()
        ));
    }
    let attributes = SECURITY_ATTRIBUTES {
        nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
        lpSecurityDescriptor: descriptor,
        bInheritHandle: 0,
    };
    let event = unsafe { CreateEventW(&attributes, 1, 0, event_name.as_ptr()) };
    let error = unsafe { GetLastError() };
    unsafe { LocalFree(descriptor) };
    if event.is_null() {
        return Err(format!(
            "Creating update handshake: {}",
            io::Error::from_raw_os_error(error as i32)
        ));
    }
    let event = Handle(event);
    if error == ERROR_ALREADY_EXISTS {
        return Err("The update handshake already exists".into());
    }
    Ok((nonce, event))
}

pub(super) fn install(app: &AppHandle, info: &UpdateInfo) -> Result<(), String> {
    require_normal_privileges()?;
    let executable = installed_executable()?;
    let filename = safe_filename(
        info.asset_name
            .as_deref()
            .ok_or("Missing NSIS update filename")?,
    )?;
    if info.install_kind != "windows-nsis" || !is_windows_x64_installer(filename) {
        return Err("The release has no matching Windows NSIS installer".into());
    }
    let url = https_url(
        info.download_url
            .as_deref()
            .ok_or("Missing NSIS update URL")?,
    )?;
    let digest = info
        .asset_sha256
        .as_deref()
        .ok_or("The Windows update requires SHA-256")?;
    let temp = TempDownload::new()?;
    let installer = temp.directory.join(filename);
    emit(app, "downloading", "Downloading update", Some(info.clone()));
    fetch(&url, &installer, false)?;
    // Prevent replacement or modification from verification through launch.
    const FILE_SHARE_READ: u32 = 1;
    let verified_file = fs::OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&installer)
        .map_err(|err| format!("Locking the installer for verification: {err}"))?;
    emit(
        app,
        "verifying",
        "Verifying update SHA-256",
        Some(info.clone()),
    );
    verify_sha256(&verified_file, digest)?;

    let (nonce, ready) = ready_event()?;
    let handoff = temp.directory.join("app-shutdown");
    emit(
        app,
        "installing",
        "Waiting for the Windows installer",
        Some(info.clone()),
    );
    let mut helper = powershell(include_str!("windows_launcher.ps1"))?
        .env("TAENG_UPDATER_EXE", executable)
        .env("TAENG_UPDATER_DIR", &temp.directory)
        .env("TAENG_UPDATER_INSTALLER", &installer)
        .env("TAENG_UPDATER_HANDOFF", &handoff)
        .env("TAENG_UPDATER_PID", std::process::id().to_string())
        .env("TAENG_UPDATER_NONCE", nonce)
        .creation_flags(0x08000000) // CREATE_NO_WINDOW
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|err| format!("Launching the update helper: {err}"))?;

    loop {
        if let Some(status) = helper
            .try_wait()
            .map_err(|err| format!("Waiting for update helper: {err}"))?
        {
            return Err(match status.code() {
                Some(0) => "The installer exited without requesting app shutdown".into(),
                Some(1) => "The Windows update was cancelled".into(),
                Some(2) => "The Windows installer failed its preflight or installation".into(),
                Some(3) => "Windows could not launch the installer".into(),
                _ => format!("The Windows update helper failed ({status})"),
            });
        }
        match unsafe { WaitForSingleObject(ready.0, 100) } {
            WAIT_TIMEOUT => {}
            WAIT_OBJECT_0 => {
                if let Err(err) = fs::OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&handoff)
                {
                    let _ = helper.wait();
                    return Err(format!("Authorizing update shutdown: {err}"));
                }
                // The helper now owns restart and cleanup, including on NSIS failure.
                std::mem::forget(temp);
                app.exit(0);
                return Ok(());
            }
            _ => {
                let error = io::Error::last_os_error();
                let _ = helper.wait();
                return Err(format!("Waiting for installer handshake: {error}"));
            }
        }
    }
}
