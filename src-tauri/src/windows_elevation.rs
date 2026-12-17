use serde::Serialize;
use tauri::AppHandle;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WindowsElevationStatus {
    supported: bool,
    elevated: bool,
    in_progress: bool,
}

#[cfg(windows)]
impl WindowsElevationStatus {
    pub(crate) fn can_restart(&self) -> bool {
        self.supported && !self.elevated && !self.in_progress
    }
}

#[tauri::command]
pub(crate) fn windows_elevation_status() -> WindowsElevationStatus {
    #[cfg(windows)]
    if let Ok(elevated) = windows::is_elevated() {
        return WindowsElevationStatus {
            supported: true,
            elevated,
            in_progress: windows::in_progress(),
        };
    }
    WindowsElevationStatus {
        supported: false,
        elevated: false,
        in_progress: false,
    }
}

pub(crate) async fn restart_as_administrator(app: AppHandle) -> Result<(), String> {
    #[cfg(windows)]
    return tauri::async_runtime::spawn_blocking(move || windows::restart(&app))
        .await
        .map_err(|_| "restartFailed".to_string())?;
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("unsupported".into())
    }
}

#[cfg(windows)]
pub(crate) use windows::{prepare_startup, startup_ready};

#[cfg(windows)]
mod windows {
    use super::AppHandle;
    use std::{
        ffi::{OsStr, OsString},
        fs::File,
        io::{self, Read, Write},
        mem::{size_of, size_of_val},
        os::windows::{
            ffi::{OsStrExt, OsStringExt},
            io::{AsRawHandle, FromRawHandle, OwnedHandle},
        },
        path::PathBuf,
        ptr,
        sync::{
            atomic::{AtomicBool, Ordering},
            mpsc::{self, SyncSender},
            Mutex,
        },
        thread,
        time::{Duration, Instant},
    };
    use windows_sys::Win32::{
        Foundation::{
            ERROR_CANCELLED, ERROR_PIPE_CONNECTED, ERROR_PIPE_LISTENING, GENERIC_READ,
            GENERIC_WRITE, HANDLE, INVALID_HANDLE_VALUE, WAIT_OBJECT_0, WAIT_TIMEOUT,
        },
        Security::{
            Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG},
            EqualSid, GetTokenInformation, TokenElevation, TokenUser, TOKEN_ELEVATION, TOKEN_QUERY,
            TOKEN_USER,
        },
        Storage::FileSystem::{
            CreateFileW, FILE_FLAG_FIRST_PIPE_INSTANCE, OPEN_EXISTING, PIPE_ACCESS_DUPLEX,
            SECURITY_ANONYMOUS, SECURITY_SQOS_PRESENT,
        },
        System::{
            Com::{
                CoInitializeEx, CoTaskMemFree, CoUninitialize, COINIT_APARTMENTTHREADED,
                COINIT_DISABLE_OLE1DDE,
            },
            Pipes::{
                ConnectNamedPipe, CreateNamedPipeW, GetNamedPipeClientProcessId,
                GetNamedPipeServerProcessId, PeekNamedPipe, PIPE_NOWAIT,
                PIPE_REJECT_REMOTE_CLIENTS,
            },
            Threading::{
                GetCurrentProcess, GetProcessId, OpenProcess, OpenProcessToken,
                WaitForSingleObject, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_SYNCHRONIZE,
            },
        },
        UI::{
            Shell::{
                FOLDERID_LocalAppData, SHGetKnownFolderPath, ShellExecuteExW, SEE_MASK_FLAG_NO_UI,
                SEE_MASK_NOASYNC, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW,
            },
            WindowsAndMessaging::SW_SHOWNORMAL,
        },
    };

    const HANDOFF_FLAG: &str = "--taenggeu-elevation-handoff";
    const TIMEOUT: Duration = Duration::from_secs(30);
    const EXIT_TIMEOUT_MS: u32 = 10_000;
    const POLL_INTERVAL: Duration = Duration::from_millis(50);
    // The child reports Tauri readiness, then acknowledges the parent's exit decision.
    const READY: u8 = 1;
    const COMMIT: u8 = 2;
    const ACCEPTED: u8 = 3;

    static RESTARTING: AtomicBool = AtomicBool::new(false);
    static STARTUP_READY: Mutex<Option<SyncSender<()>>> = Mutex::new(None);

    fn wide(value: impl AsRef<OsStr>) -> Vec<u16> {
        value.as_ref().encode_wide().chain([0]).collect()
    }

    fn owned_handle(handle: HANDLE) -> io::Result<OwnedHandle> {
        if handle.is_null() || handle == INVALID_HANDLE_VALUE {
            return Err(io::Error::last_os_error());
        }
        // All callers pass a newly obtained, independently closeable handle.
        Ok(unsafe { OwnedHandle::from_raw_handle(handle) })
    }

    fn token(process: HANDLE) -> io::Result<OwnedHandle> {
        let mut token = ptr::null_mut();
        if unsafe { OpenProcessToken(process, TOKEN_QUERY, &mut token) } == 0 {
            return Err(io::Error::last_os_error());
        }
        owned_handle(token)
    }

    pub(super) fn is_elevated() -> io::Result<bool> {
        let token = token(unsafe { GetCurrentProcess() })?;
        let mut elevation = TOKEN_ELEVATION::default();
        let mut size = 0;
        if unsafe {
            GetTokenInformation(
                token.as_raw_handle(),
                TokenElevation,
                (&mut elevation as *mut TOKEN_ELEVATION).cast(),
                size_of::<TOKEN_ELEVATION>() as u32,
                &mut size,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(elevation.TokenIsElevated != 0)
    }

    fn token_user(process: HANDLE) -> io::Result<Vec<usize>> {
        let token = token(process)?;
        let mut size = 0;
        unsafe {
            GetTokenInformation(
                token.as_raw_handle(),
                TokenUser,
                ptr::null_mut(),
                0,
                &mut size,
            );
        }
        if size < size_of::<TOKEN_USER>() as u32 {
            return Err(io::Error::last_os_error());
        }
        // TOKEN_USER contains an aligned pointer into this allocation.
        let mut buffer = vec![0_usize; (size as usize).div_ceil(size_of::<usize>())];
        if unsafe {
            GetTokenInformation(
                token.as_raw_handle(),
                TokenUser,
                buffer.as_mut_ptr().cast(),
                size_of_val(buffer.as_slice()) as u32,
                &mut size,
            )
        } == 0
        {
            return Err(io::Error::last_os_error());
        }
        Ok(buffer)
    }

    fn same_user(original: &OwnedHandle) -> io::Result<bool> {
        let original = token_user(original.as_raw_handle())?;
        let current = token_user(unsafe { GetCurrentProcess() })?;
        // The SID pointers are valid while both TOKEN_USER buffers are in scope.
        Ok(unsafe {
            let original = &*original.as_ptr().cast::<TOKEN_USER>();
            let current = &*current.as_ptr().cast::<TOKEN_USER>();
            EqualSid(original.User.Sid, current.User.Sid) != 0
        })
    }

    fn pipe_name(nonce: &str) -> Vec<u16> {
        wide(format!(r"\\.\pipe\TaenggeuPet.Elevation.{nonce}"))
    }

    fn new_nonce() -> io::Result<String> {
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
            return Err(io::Error::other("Could not generate a restart nonce"));
        }
        Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
    }

    fn receive(pipe: &mut File, expected: u8, deadline: Instant) -> io::Result<()> {
        while Instant::now() < deadline {
            let mut available = 0;
            if unsafe {
                PeekNamedPipe(
                    pipe.as_raw_handle(),
                    ptr::null_mut(),
                    0,
                    ptr::null_mut(),
                    &mut available,
                    ptr::null_mut(),
                )
            } == 0
            {
                return Err(io::Error::last_os_error());
            }
            if available != 0 {
                let mut message = [0];
                pipe.read_exact(&mut message)?;
                return if message == [expected] {
                    Ok(())
                } else {
                    Err(io::Error::other("Unexpected elevation handoff message"))
                };
            }
            thread::sleep(POLL_INTERVAL);
        }
        Err(io::ErrorKind::TimedOut.into())
    }

    fn launch_elevated(nonce: &str) -> io::Result<OwnedHandle> {
        let executable = std::env::current_exe()?;
        let executable_path = wide(&executable);
        let directory = executable.parent().map(wide).unwrap_or_else(|| wide(""));
        let verb = wide("runas");
        let parameters = wide(format!("{HANDOFF_FLAG} {} {nonce}", std::process::id()));
        let mut request = SHELLEXECUTEINFOW {
            cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS | SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
            lpVerb: verb.as_ptr(),
            lpFile: executable_path.as_ptr(),
            lpParameters: parameters.as_ptr(),
            lpDirectory: directory.as_ptr(),
            nShow: SW_SHOWNORMAL,
            ..Default::default()
        };
        // ShellExecuteEx can activate COM-based shell extensions on this worker thread.
        let result = unsafe {
            CoInitializeEx(
                ptr::null(),
                (COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) as u32,
            )
        };
        if result < 0 {
            return Err(io::Error::other(format!(
                "COM initialization failed: {result:#x}"
            )));
        }
        let process = if unsafe { ShellExecuteExW(&mut request) } != 0 {
            owned_handle(request.hProcess)
        } else {
            Err(io::Error::last_os_error())
        };
        unsafe { CoUninitialize() };
        process
    }

    fn wait_for_child(pipe: &mut File, child: &OwnedHandle, deadline: Instant) -> io::Result<()> {
        let expected_pid = unsafe { GetProcessId(child.as_raw_handle()) };
        if expected_pid == 0 {
            return Err(io::Error::last_os_error());
        }
        loop {
            if Instant::now() >= deadline {
                return Err(io::ErrorKind::TimedOut.into());
            }
            if unsafe { WaitForSingleObject(child.as_raw_handle(), 0) } != WAIT_TIMEOUT {
                return Err(io::Error::other(
                    "Elevated process exited before connecting",
                ));
            }
            if unsafe { ConnectNamedPipe(pipe.as_raw_handle(), ptr::null_mut()) } != 0 {
                break;
            }
            let error = io::Error::last_os_error();
            match error.raw_os_error().map(|code| code as u32) {
                Some(ERROR_PIPE_CONNECTED) => break,
                Some(ERROR_PIPE_LISTENING) => thread::sleep(POLL_INTERVAL),
                _ => return Err(error),
            }
        }

        let mut pid = 0;
        if unsafe { GetNamedPipeClientProcessId(pipe.as_raw_handle(), &mut pid) } == 0
            || pid != expected_pid
        {
            return Err(io::Error::other("Unexpected elevation handoff client"));
        }
        receive(pipe, READY, deadline)?;
        pipe.write_all(&[COMMIT])?;
        receive(pipe, ACCEPTED, deadline)?;
        if unsafe { WaitForSingleObject(child.as_raw_handle(), 0) } != WAIT_TIMEOUT {
            return Err(io::Error::other("Elevated process exited during handoff"));
        }
        Ok(())
    }

    fn request_restart() -> Result<(), &'static str> {
        let nonce = new_nonce().map_err(|_| "restartFailed")?;
        let name = pipe_name(&nonce);
        let mut pipe = File::from(
            owned_handle(unsafe {
                CreateNamedPipeW(
                    name.as_ptr(),
                    PIPE_ACCESS_DUPLEX | FILE_FLAG_FIRST_PIPE_INSTANCE,
                    PIPE_NOWAIT | PIPE_REJECT_REMOTE_CLIENTS,
                    1,
                    64,
                    64,
                    0,
                    ptr::null(),
                )
            })
            .map_err(|_| "restartFailed")?,
        );
        let child = launch_elevated(&nonce).map_err(|error| {
            if error.raw_os_error() == Some(ERROR_CANCELLED as i32) {
                "cancelled"
            } else {
                eprintln!("Could not launch elevated TaenggeuPet: {error}");
                "restartFailed"
            }
        })?;
        // Time spent waiting for the user at the UAC prompt is outside the startup deadline.
        wait_for_child(&mut pipe, &child, Instant::now() + TIMEOUT).map_err(|error| {
            eprintln!("TaenggeuPet elevation handoff failed: {error}");
            "startupFailed"
        })
    }

    pub(super) fn in_progress() -> bool {
        RESTARTING.load(Ordering::Acquire)
    }

    pub(super) fn restart(app: &AppHandle) -> Result<(), String> {
        if is_elevated().map_err(|_| "restartFailed")? {
            return Err("alreadyElevated".into());
        }
        if RESTARTING.swap(true, Ordering::AcqRel) {
            return Err("inProgress".into());
        }
        match request_restart() {
            Ok(()) => {
                app.exit(0);
                Ok(())
            }
            Err(error) => {
                RESTARTING.store(false, Ordering::Release);
                Err(error.into())
            }
        }
    }

    fn open_parent_pipe(pid: u32, nonce: &str) -> io::Result<(File, OwnedHandle)> {
        let parent = owned_handle(unsafe {
            OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                pid,
            )
        })?;
        if !same_user(&parent)? {
            return Err(io::Error::other(
                "Administrator account differs from the current user",
            ));
        }
        let mut server_pid = 0;
        let name = pipe_name(nonce);
        let pipe = owned_handle(unsafe {
            // Never allow the normal-integrity server to impersonate this client.
            CreateFileW(
                name.as_ptr(),
                GENERIC_READ | GENERIC_WRITE,
                0,
                ptr::null(),
                OPEN_EXISTING,
                SECURITY_SQOS_PRESENT | SECURITY_ANONYMOUS,
                ptr::null_mut(),
            )
        })?;
        if unsafe { GetNamedPipeServerProcessId(pipe.as_raw_handle(), &mut server_pid) } == 0
            || server_pid != pid
        {
            return Err(io::Error::other("Unexpected elevation handoff server"));
        }
        Ok((File::from(pipe), parent))
    }

    fn local_root() -> io::Result<PathBuf> {
        let mut raw_path = ptr::null_mut();
        let result = unsafe {
            SHGetKnownFolderPath(&FOLDERID_LocalAppData, 0, ptr::null_mut(), &mut raw_path)
        };
        if result < 0 || raw_path.is_null() {
            unsafe { CoTaskMemFree(raw_path.cast()) };
            return Err(io::Error::other(
                "Could not locate the current user's local app data",
            ));
        }
        // The shell allocates a null-terminated path with CoTaskMemAlloc.
        let path = unsafe {
            let mut length = 0;
            while *raw_path.add(length) != 0 {
                length += 1;
            }
            let path = OsString::from_wide(std::slice::from_raw_parts(raw_path, length));
            CoTaskMemFree(raw_path.cast());
            path
        };
        Ok(PathBuf::from(path).join("com.taenggeu.pet"))
    }

    pub(crate) fn prepare_startup() -> Result<(), String> {
        let mut args = std::env::args_os().skip(1);
        let handoff = args.next().is_some_and(|arg| arg == HANDOFF_FLAG);
        let root = local_root().map_err(|error| error.to_string())?;
        let elevated = is_elevated();
        if handoff && !matches!(elevated, Ok(true)) {
            return Err("The restart did not start with administrator privileges".into());
        }
        if matches!(elevated, Ok(true)) {
            // Run from main before Tauri creates any threads or WebViews. Settings and
            // packs still use Tauri's original per-user app-data directories.
            let path = root.join("WebView2-Administrator");
            std::env::set_var("WEBVIEW2_USER_DATA_FOLDER", path);
        }
        if !handoff {
            if std::env::args_os().nth(1).as_deref() == Some(OsStr::new("--restore-cursors-for-uninstall")) {
                return Ok(());
            }
            return crate::windows_instance::claim(&root, false);
        }
        let pid = args
            .next()
            .and_then(|arg| arg.to_str()?.parse::<u32>().ok());
        let nonce = args.next();
        let nonce = nonce.as_deref().and_then(OsStr::to_str).filter(|nonce| {
            nonce.len() == 32 && nonce.bytes().all(|byte| byte.is_ascii_hexdigit())
        });
        let (Some(pid), Some(nonce), None) = (pid, nonce, args.next()) else {
            return Err("Invalid elevation handoff arguments".into());
        };
        let (mut pipe, parent) = open_parent_pipe(pid, nonce).map_err(|error| error.to_string())?;
        crate::windows_instance::claim(&root, true)?;
        let (ready_tx, ready_rx) = mpsc::sync_channel(1);
        *STARTUP_READY.lock().expect("startup readiness lock") = Some(ready_tx);
        thread::spawn(move || {
            let deadline = Instant::now() + TIMEOUT;
            if ready_rx.recv_timeout(TIMEOUT).is_err()
                || pipe.write_all(&[READY]).is_err()
                || receive(&mut pipe, COMMIT, deadline).is_err()
                || pipe.write_all(&[ACCEPTED]).is_err()
                || unsafe { WaitForSingleObject(parent.as_raw_handle(), EXIT_TIMEOUT_MS) }
                    != WAIT_OBJECT_0
            {
                std::process::exit(1);
            }
        });
        Ok(())
    }

    pub(crate) fn startup_ready() {
        if let Some(ready) = STARTUP_READY.lock().expect("startup readiness lock").take() {
            let _ = ready.try_send(());
        }
    }
}
