use super::{
    download, emit, https_url, powershell, windows_verify, AppHandle, TempDownload, UpdateInfo,
};
use std::{
    ffi::{OsStr, OsString},
    fs, io,
    os::windows::{
        ffi::{OsStrExt, OsStringExt},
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
        return Err("Could not generate the update handshake nonce".into());
    }
    let nonce: String = bytes.iter().map(|byte| format!("{byte:02x}")).collect();
    let event_name = wide(format!(r"Local\TaenggeuPet.UpdateReady.{nonce}"));
    let sddl = wide("D:P(A;;GA;;;SY)(A;;GA;;;OW)");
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

use std::{io::Write, os::windows::fs::MetadataExt, path::Path, process::Child};
use windows_sys::Win32::{
    System::Threading::{OpenEventW, SetEvent, EVENT_MODIFY_STATE},
    UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR},
};

pub(crate) fn check_runtime() -> Result<(), String> {
    if tauri::webview_version().is_ok_and(|v| !v.is_empty()) {
        return Ok(());
    }
    let message = "未检测到 Microsoft Edge WebView2 Runtime，请安装后重新打开泰蛋。\nMicrosoft Edge WebView2 Runtime is required. Install the Evergreen Runtime and reopen TaenggeuPet.\nhttps://developer.microsoft.com/microsoft-edge/webview2/";
    unsafe {
        MessageBoxW(
            ptr::null_mut(),
            wide(message).as_ptr(),
            wide("TaenggeuPet").as_ptr(),
            MB_ICONERROR,
        );
    }
    Err(message.into())
}

pub(crate) fn startup_ready() {
    let Ok(nonce) = std::env::var("TAENG_HEALTH") else {
        return;
    };
    if nonce.len() != 32 || !nonce.bytes().all(|c| c.is_ascii_hexdigit()) {
        return;
    }
    let name = wide(format!(r"Local\TaenggeuPet.Health.{nonce}"));
    unsafe {
        let event = OpenEventW(EVENT_MODIFY_STATE, 0, name.as_ptr());
        if !event.is_null() {
            SetEvent(event);
            CloseHandle(event);
        }
    }
}

// Only the running image is a production target. No path comes from IPC,
// command-line arguments, the download URL, or the manifest.
fn safe_target(path: &Path) -> bool {
    use std::path::{Component, Prefix};
    use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return false;
    };
    let Prefix::Disk(letter) = prefix.kind() else {
        return false;
    };
    let root = wide(format!(r"{}:\", char::from(letter)));
    // DRIVE_REMOVABLE or DRIVE_FIXED, never a mapped network share.
    matches!(unsafe { GetDriveTypeW(root.as_ptr()) }, 2 | 3)
        && path.is_absolute()
        && path
            .extension()
            .is_some_and(|e| e.eq_ignore_ascii_case("exe"))
        && path.components().skip(1).all(|part| match part {
            Component::RootDir => true,
            Component::Normal(s) => s
                .to_str()
                .is_some_and(|s| !s.contains(':') && !s.ends_with([' ', '.'])),
            _ => false,
        })
        && path
            .ancestors()
            .all(|p| fs::symlink_metadata(p).is_ok_and(|m| m.file_attributes() & 0x400 == 0))
        && path
            .metadata()
            .is_ok_and(|m| m.is_file() && !m.permissions().readonly())
}

const LAUNCHER: &str = include_str!("windows_launcher.ps1");

fn handoff(
    target: &Path,
    bytes: &[u8],
    digest: &str,
    parent: u32,
    script: &str,
) -> Result<Child, &'static str> {
    require_normal_privileges().map_err(|_| "privilege")?;
    if !safe_target(target) {
        return Err("windowsLocation");
    }
    let previous = super::sha256(fs::File::open(target).map_err(|_| "windowsLocation")?)
        .map_err(|_| "windowsLocation")?;
    let (nonce, ready) = ready_event().map_err(|_| "launch")?;
    let stage = target.with_file_name(format!(".taeng-{nonce}.tmp"));
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&stage)
        .map_err(|_| "windowsLocation")?;
    let result = (|| {
        file.write_all(bytes)
            .and_then(|_| file.sync_all())
            .map_err(|_| "storage")?;
        drop(file);
        let mut helper = powershell(script)
            .map_err(|_| "launch")?
            .env("TAENG_UPDATER_EXE", target)
            .env("TAENG_UPDATER_PID", parent.to_string())
            .env("TAENG_UPDATER_NONCE", nonce)
            .env("TAENG_DIGEST", digest)
            .env("TAENG_PREVIOUS", previous)
            .current_dir(powershell_path().map_err(|_| "launch")?.parent().unwrap())
            .creation_flags(0x08000000)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| "launch")?;
        for _ in 0..300 {
            if let Some(status) = helper.try_wait().map_err(|_| "launch")? {
                return Err(if status.code() == Some(2) {
                    "windowsLocation"
                } else {
                    "launch"
                });
            }
            match unsafe { WaitForSingleObject(ready.0, 100) } {
                WAIT_TIMEOUT => {}
                WAIT_OBJECT_0 => return Ok(helper),
                _ => break,
            }
        }
        let _ = helper.kill();
        let _ = helper.wait();
        Err("launch")
    })();
    if result.is_err() {
        let _ = fs::remove_file(stage);
    }
    result
}

pub(super) fn install(app: &AppHandle, info: &UpdateInfo) -> Result<(), &'static str> {
    require_normal_privileges().map_err(|_| "privilege")?;
    let target = std::env::current_exe().map_err(|_| "windowsLocation")?;
    if !safe_target(&target) {
        return Err("windowsLocation");
    }
    let url = https_url(info.download_url.as_deref().ok_or("manual")?).map_err(|_| "manual")?;
    let digest = info.asset_sha256.as_deref().ok_or("manual")?;
    let temp = TempDownload::new().map_err(|_| "storage")?;
    let path = temp.directory.join("download.bin");
    emit(app, "downloading", "Downloading update", Some(info.clone()));
    download(app, &url, &path)?;
    emit(
        app,
        "verifying",
        "Verifying signed executable",
        Some(info.clone()),
    );
    let bytes = fs::read(&path).map_err(|_| "storage")?;
    drop(temp);
    windows_verify::verify(
        &bytes,
        digest,
        info.signature.as_deref().ok_or("signature")?,
        &info.latest_version,
    )?;
    emit(app, "installing", "Restarting", Some(info.clone()));
    handoff(&target, &bytes, digest, std::process::id(), LAUNCHER)?;
    crate::cursor::diagnostics::record_update(app, "install.handoff");
    app.exit(0);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_target_rejects_unsafe_paths() {
        for path in [
            r"app.exe",
            r"\\host\share\app.exe",
            r"\\?\C:\app.exe",
            r"C:\app.exe:stream.exe",
            r"C:\..\app.exe",
        ] {
            assert!(!safe_target(Path::new(path)));
        }
        let temp = TempDownload::new().unwrap();
        let file = temp.directory.join("test.exe");
        fs::write(&file, b"fixture").unwrap();
        assert!(safe_target(&file));
        let original = file.metadata().unwrap().permissions();
        let mut readonly = original.clone();
        readonly.set_readonly(true);
        fs::set_permissions(&file, readonly).unwrap();
        assert!(!safe_target(&file));
        fs::set_permissions(&file, original).unwrap();
    }

    #[test]
    fn windows_single_exe_smoke() {
        let Some(input) = std::env::var_os("TAENGGEU_SMOKE_EXE") else {
            return;
        };
        require_normal_privileges().unwrap();
        let source = PathBuf::from(input);
        let version = env!("CARGO_PKG_VERSION");
        let sig = fs::read_to_string(source.with_extension("exe.sig")).unwrap();
        let checksum = fs::read_to_string(source.with_extension("exe.sha256")).unwrap();
        let digest = checksum
            .trim_start_matches('\u{feff}')
            .split_whitespace()
            .next()
            .unwrap()
            .to_lowercase();
        let bytes = fs::read(&source).unwrap();
        windows_verify::verify(&bytes, &digest, &sig, version).unwrap();
        assert!(windows_verify::verify(&bytes, &digest, "", version).is_err());
        let mut changed = bytes.clone();
        changed[0] ^= 1;
        let forged = super::super::sha256(changed.as_slice()).unwrap();
        assert_eq!(
            windows_verify::verify(&changed, &forged, &sig, version),
            Err("signature")
        );
        drop(changed);
        let old = fs::read(
            powershell_path()
                .unwrap()
                .ancestors()
                .nth(3)
                .unwrap()
                .join("whoami.exe"),
        )
        .unwrap();
        for scenario in ["interrupted", "rollback", "success"] {
            let rollback = scenario == "rollback";
            let temp = TempDownload::new().unwrap();
            let target = temp.directory.join("泰蛋 [test] & app.exe");
            let data = temp.directory.join("settings.json");
            fs::write(&target, &old).unwrap();
            fs::write(&data, b"preserve").unwrap();
            // Exercise the same embedded script. Inject failure after the real
            // startup signal, suppress modal UI and stop the successful GUI.
            let action = if rollback {
                "$injected = $true; throw 'Simulated startup failure'"
            } else {
                "$child.Kill(); $child.WaitForExit(); $status = 0"
            };
            let script = LAUNCHER
                .replace("if ($failure) {", "if ($false) {")
                .replace("$status = 0", action)
                .replace("$status = 4", "if ($injected) { $status = 4 }")
                .replace(
                    "$child = Start-Verified",
                    "$env:WEBVIEW2_USER_DATA_FOLDER = [IO.Path]::Combine($directory, 'webview')\n        $child = Start-Verified",
                );
            let script = match scenario {
                // Terminate after atomic replacement, before any new GUI starts.
                "interrupted" => script.replace("$child = Start-Verified", "exit 9; $child = Start-Verified"),
                // Hold a real non-delete-sharing handle for two restore attempts.
                "rollback" => script
                    .replace("function Restore-Previous {", "function Restore-Previous { $held = Open-Verified $target $env:TAENG_DIGEST")
                    .replace("if ([IO.File]::Exists($target))", "if ($i -eq 2) { $held.Dispose() }; if ([IO.File]::Exists($target))"),
                _ => script,
            };
            let mut parent = powershell("Start-Sleep -Seconds 60")
                .unwrap()
                .spawn()
                .unwrap();
            let mut helper = handoff(&target, &bytes, &digest, parent.id(), &script).unwrap();
            assert!(fs::read(&target).unwrap() == old);
            parent.kill().unwrap();
            parent.wait().unwrap();
            let status = helper.wait().unwrap().code();
            if scenario == "interrupted" {
                assert_eq!(status, Some(9));
                assert!(fs::read(&target).unwrap() == bytes);
                let backup = fs::read_dir(&temp.directory)
                    .unwrap()
                    .flatten()
                    .find(|f| {
                        f.file_name()
                            .to_string_lossy()
                            .starts_with("TaenggeuPet-recovery-")
                    })
                    .unwrap()
                    .path();
                assert!(fs::read(&backup).unwrap() == old);
                // Exercise manual recovery without trusting a discovered EXE on startup.
                fs::rename(backup, &target).unwrap();
            } else {
                assert_eq!(status, Some(if rollback { 4 } else { 0 }));
            }
            let actual = fs::read(&target).unwrap();
            assert!(&actual == if scenario == "success" { &bytes } else { &old });
            assert_eq!(fs::read(&data).unwrap(), b"preserve");
            assert!(!fs::read_dir(&temp.directory).unwrap().flatten().any(|f| {
                let name = f.file_name();
                let name = name.to_string_lossy();
                name.starts_with(".taeng-") || name.starts_with("TaenggeuPet-recovery-")
            }));
        }
        println!("TAENGGEU_WINDOWS_SINGLE_EXE_SMOKE_OK");
    }
}
