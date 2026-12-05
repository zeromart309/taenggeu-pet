use super::diagnostics::record;
use super::snapshot::{managed_roles, parse_snapshot, CursorSnapshot, RegistryValue, EXTRA_ROLES};
use super::win_encoder::{encode_ani, encode_cur};
use super::{BakedCursorPack, CursorRgbaFrame};
use crate::config::config_dir;
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::io::{ErrorKind, Write};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use windows_sys::Win32::Foundation::{
    GetLastError, SetLastError, ERROR_FILE_NOT_FOUND, ERROR_SUCCESS,
};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    DestroyCursor, LoadImageW, SystemParametersInfoW, IMAGE_CURSOR, LR_LOADFROMFILE, SPI_SETCURSORS,
};

const CURSORS_REG_SUBKEY: &str = "Control Panel\\Cursors";

static CURSOR_SESSION: Mutex<Option<File>> = Mutex::new(None);
static CURSOR_OPERATION: Mutex<()> = Mutex::new(());

pub fn lock_cursor_directory(directory: &Path) -> Result<File, String> {
    fs::create_dir_all(directory).map_err(|error| format!("create cursor directory: {error}"))?;
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(directory.join("cursor-session.lock"))
        .map_err(|error| format!("open cursor session: {error}"))?;
    file.try_lock()
        .map_err(|error| format!("lock cursor session: {error}"))?;
    Ok(file)
}

fn claim_cursor_session(app: &AppHandle) -> Result<(), String> {
    let mut session = CURSOR_SESSION
        .lock()
        .map_err(|_| "cursor session lock poisoned")?;
    if session.is_none() {
        *session = Some(lock_cursor_directory(&config_dir(app))?);
    }
    Ok(())
}

pub fn owns_cursor_session() -> bool {
    CURSOR_SESSION.lock().is_ok_and(|session| session.is_some())
}

fn wide(value: &str) -> Vec<u16> {
    value.encode_utf16().chain([0]).collect()
}

fn backup_path(app: &AppHandle) -> PathBuf {
    config_dir(app).join("cursor-backup.json")
}

fn cursor_assets_dir(app: &AppHandle) -> PathBuf {
    app.path()
        .app_local_data_dir()
        .unwrap_or_else(|_| config_dir(app))
        .join("cursors")
}

fn is_managed_value(value: &RegistryValue, stem: &str, assets: &Path, backup: &Path) -> bool {
    if value.kind != REG_SZ {
        return false;
    }
    let words: Vec<_> = value
        .bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .take_while(|&word| word != 0)
        .collect();
    let path = PathBuf::from(std::ffi::OsString::from_wide(&words));
    let legacy_dir = backup.with_file_name("cursors");
    (path.parent() == Some(assets) || path.parent() == Some(legacy_dir.as_path()))
        && path
            .file_stem()
            .is_some_and(|name| name == format!("taenggeu-{stem}").as_str())
        && path
            .extension()
            .is_some_and(|ext| ext == "cur" || ext == "ani")
}

pub fn has_pending_backup(app: &AppHandle) -> bool {
    backup_path(app).exists()
}

struct RegKeyGuard(HKEY);

impl Drop for RegKeyGuard {
    fn drop(&mut self) {
        if !self.0.is_null() {
            unsafe { RegCloseKey(self.0) };
        }
    }
}

fn open_cursors_key(access: u32) -> Result<RegKeyGuard, String> {
    let subkey = wide(CURSORS_REG_SUBKEY);
    let mut hkey: HKEY = null_mut();
    let status = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, access, &mut hkey) };
    if status != ERROR_SUCCESS {
        return Err(format!(
            "open HKCU\\Control Panel\\Cursors failed: {status}"
        ));
    }
    Ok(RegKeyGuard(hkey))
}

fn read_reg_value(hkey: HKEY, name: &str) -> Result<Option<RegistryValue>, String> {
    let name_wide = wide(name);
    let mut kind = 0;
    let mut size = 0;
    let status = unsafe {
        RegQueryValueExW(
            hkey,
            name_wide.as_ptr(),
            null_mut(),
            &mut kind,
            null_mut(),
            &mut size,
        )
    };
    if status == ERROR_FILE_NOT_FOUND {
        return Ok(None);
    }
    if status != ERROR_SUCCESS {
        return Err(format!(
            "query cursor registry value '{name}' failed: {status}"
        ));
    }
    let mut bytes = vec![0; size as usize];
    let status = unsafe {
        RegQueryValueExW(
            hkey,
            name_wide.as_ptr(),
            null_mut(),
            &mut kind,
            bytes.as_mut_ptr(),
            &mut size,
        )
    };
    if status != ERROR_SUCCESS {
        return Err(format!(
            "read cursor registry value '{name}' failed: {status}"
        ));
    }
    bytes.truncate(size as usize);
    Ok(Some(RegistryValue { kind, bytes }))
}

fn write_reg_value(hkey: HKEY, name: &str, value: &RegistryValue) -> Result<(), String> {
    let name_wide = wide(name);
    let status = unsafe {
        RegSetValueExW(
            hkey,
            name_wide.as_ptr(),
            0,
            value.kind,
            value.bytes.as_ptr(),
            value.bytes.len() as u32,
        )
    };
    if status != ERROR_SUCCESS {
        return Err(format!(
            "write cursor registry value '{name}' failed: {status}"
        ));
    }
    Ok(())
}

fn delete_reg_value(hkey: HKEY, name: &str) -> Result<(), String> {
    let wname = wide(name);
    let status = unsafe { RegDeleteValueW(hkey, wname.as_ptr()) };
    if status != ERROR_SUCCESS && status != ERROR_FILE_NOT_FOUND {
        return Err(format!(
            "delete cursor registry value '{name}' failed: {status}"
        ));
    }
    Ok(())
}

fn reload_system_cursors() -> Result<(), String> {
    // The scheme paths are already persisted in HKCU. This SPI call only reloads them.
    let (result, code) = unsafe {
        SetLastError(ERROR_SUCCESS);
        let result = SystemParametersInfoW(SPI_SETCURSORS, 0, null_mut(), 0);
        (result, GetLastError())
    };
    if result != 0 {
        return Ok(());
    }
    if code == ERROR_SUCCESS {
        Err("SystemParametersInfoW(SPI_SETCURSORS) failed without a Windows error code".into())
    } else {
        Err(format!(
            "SystemParametersInfoW(SPI_SETCURSORS) failed: {code}"
        ))
    }
}

fn verify_reg_value(key: HKEY, role: &str, expected: Option<&RegistryValue>) -> Result<(), String> {
    let actual = read_reg_value(key, role)?;
    let matches = match (expected, actual) {
        (Some(expected), Some(actual)) => {
            expected.kind == actual.kind && expected.bytes == actual.bytes
        }
        (None, None) => true,
        _ => false,
    };
    if matches {
        Ok(())
    } else {
        Err(format!("registry read-back mismatch for {role}"))
    }
}

fn snapshot_if_needed(path: &Path, assets: &Path) -> Result<CursorSnapshot, String> {
    let mut snapshot = match fs::read(path) {
        Ok(raw) => parse_snapshot(&raw)?,
        Err(error) if error.kind() == ErrorKind::NotFound => BTreeMap::new(),
        Err(error) => return Err(format!("read cursor backup: {error}")),
    };
    if managed_roles().all(|(role, _)| snapshot.contains_key(role)) {
        return Ok(snapshot);
    }

    let key = open_cursors_key(KEY_QUERY_VALUE)?;
    for (role, stem) in managed_roles() {
        if snapshot.contains_key(role) {
            continue;
        }
        let current = read_reg_value(key.0, role)?;
        if current
            .as_ref()
            .is_some_and(|value| is_managed_value(value, stem, assets, path))
        {
            return Err(format!("cannot back up {role}: original cursor is missing"));
        }
        snapshot.insert(role.to_owned(), current);
    }

    // Preserve the legacy originals and publish the complete snapshot before changing any role.
    let json = serde_json::to_vec_pretty(&snapshot)
        .map_err(|error| format!("serialize cursor backup: {error}"))?;
    let tmp = path.with_extension("json.tmp");
    let mut file = File::create(&tmp).map_err(|error| format!("create cursor backup: {error}"))?;
    file.write_all(&json)
        .and_then(|()| file.sync_all())
        .map_err(|error| format!("write cursor backup: {error}"))?;
    drop(file);
    fs::rename(&tmp, path).map_err(|error| format!("publish cursor backup: {error}"))?;
    Ok(snapshot)
}

fn encode_role(
    role: &str,
    stem: &str,
    frames: &[CursorRgbaFrame],
) -> Result<(String, Vec<u8>), String> {
    let (ext, encoded) = if frames.len() > 1 {
        ("ani", encode_ani(frames, 10))
    } else {
        ("cur", encode_cur(frames))
    };
    let bytes = encoded.map_err(|error| format!("encode {role} cursor: {error}"))?;
    Ok((format!("taenggeu-{stem}.{ext}"), bytes))
}

fn write_cursor_file(dir: &Path, filename: &str, bytes: &[u8]) -> Result<RegistryValue, String> {
    let target = dir.join(filename);
    let tmp = dir.join(format!("{filename}.tmp"));
    fs::write(&tmp, bytes)
        .and_then(|()| fs::rename(&tmp, &target))
        .map_err(|error| format!("write cursor file {filename}: {error}"))?;
    let bytes = target
        .as_os_str()
        .encode_wide()
        .chain([0])
        .flat_map(u16::to_le_bytes)
        .collect();
    Ok(RegistryValue {
        kind: REG_SZ,
        bytes,
    })
}

fn probe_cursor_file(path: &Path) -> Result<(), u32> {
    let wide: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let cursor = unsafe {
        LoadImageW(
            null_mut(),
            wide.as_ptr(),
            IMAGE_CURSOR,
            0,
            0,
            LR_LOADFROMFILE,
        )
    };
    if cursor.is_null() {
        return Err(unsafe { GetLastError() });
    }
    unsafe { DestroyCursor(cursor) };
    Ok(())
}

fn load_cursor(app: &AppHandle, role: &str, kind: &str, path: &Path) -> Result<(), String> {
    probe_cursor_file(path).map_err(|code| {
        record(
            app,
            &format!("load.failed role={role} format={kind} win32={code}"),
        );
        format!("{role}: Windows could not load {kind} cursor ({code})")
    })?;
    record(app, &format!("load.ok role={role} format={kind}"));
    Ok(())
}

pub fn apply_pack(
    app: &AppHandle,
    pack: &BakedCursorPack,
    keep_text_beam: bool,
) -> Result<(), String> {
    let _operation = CURSOR_OPERATION
        .lock()
        .map_err(|_| "cursor operation lock poisoned")?;
    record(app, "apply.begin");
    if let Err(error) = claim_cursor_session(app) {
        record(app, "apply.failed stage=session");
        return Err(error);
    }
    let backup = backup_path(app);
    let assets = cursor_assets_dir(app);

    let app_starting_frames = if pack.app_starting_frames.is_empty() {
        &pack.arrow_frames
    } else {
        &pack.app_starting_frames
    };
    let legacy_frames = [
        Some(pack.arrow_frames.as_slice()),
        Some(pack.hand_frames.as_slice()),
        Some(pack.wait_frames.as_slice()),
        Some(app_starting_frames.as_slice()),
        (!keep_text_beam).then_some(pack.text_frames.as_slice()),
    ];
    let extra_frames =
        EXTRA_ROLES.map(|(role, _)| pack.extra_role_frames.get(role).map(Vec::as_slice));
    let mut assets_to_apply = Vec::new();
    let mut static_fallbacks = Vec::new();
    if let Err(error) = fs::create_dir_all(&assets) {
        record(
            app,
            &format!("apply.failed stage=directory os={:?}", error.raw_os_error()),
        );
        return Err("create cursor asset directory failed".into());
    }
    for ((role, stem), frames) in managed_roles().zip(legacy_frames.into_iter().chain(extra_frames))
    {
        let Some(frames) = frames else {
            assets_to_apply.push(None);
            static_fallbacks.push(None);
            continue;
        };
        let (filename, bytes) = encode_role(role, stem, frames).inspect_err(|_| {
            record(app, &format!("apply.failed stage=encode role={role}"));
        })?;
        let value = write_cursor_file(&assets, &filename, &bytes).inspect_err(|_| {
            record(app, &format!("apply.failed stage=write role={role}"));
        })?;
        let kind = if frames.len() > 1 { "ani" } else { "cur" };
        let mut fallback = None;
        let value = match load_cursor(app, role, kind, &assets.join(&filename)) {
            Ok(()) => {
                if frames.len() > 1 {
                    fallback = Some(&frames[..1]);
                }
                value
            }
            Err(_) if frames.len() > 1 => {
                let (filename, bytes) = encode_role(role, stem, &frames[..1])?;
                let value = write_cursor_file(&assets, &filename, &bytes)?;
                load_cursor(app, role, "cur", &assets.join(&filename))?;
                record(app, &format!("load.fallback role={role}"));
                value
            }
            Err(error) => return Err(error),
        };
        assets_to_apply.push(Some(value));
        static_fallbacks.push(fallback);
    }
    let snapshot = snapshot_if_needed(&backup, &assets).inspect_err(|_| {
        record(app, "apply.failed stage=backup");
    })?;
    record(app, &format!("backup.ready roles={}", snapshot.len()));
    let result = (|| {
        let key = open_cursors_key(KEY_QUERY_VALUE | KEY_SET_VALUE)
            .inspect_err(|error| record(app, &format!("registry.failed stage=open {error}")))?;
        for ((role, stem), cursor) in managed_roles().zip(&assets_to_apply) {
            if let Some(value) = cursor {
                write_reg_value(key.0, role, value)
                    .and_then(|()| verify_reg_value(key.0, role, Some(value)))
                    .inspect_err(|error| record(app, &format!("registry.failed {error}")))?;
                record(app, &format!("registry.ok role={role}"));
            } else if read_reg_value(key.0, role)?
                .is_some_and(|value| is_managed_value(&value, stem, &assets, &backup))
            {
                restore_role(key.0, role, &snapshot)?;
            }
        }
        if let Err(error) = reload_system_cursors() {
            record(app, &format!("refresh.failed mode=preferred {error}"));
            if !static_fallbacks.iter().any(Option::is_some) {
                return Err(error);
            }
            // Individual files can load successfully while a full system scheme reload fails.
            // Try one all-static scheme before rolling back to the user's originals.
            record(app, "refresh.retry mode=static");
            for (((role, stem), active), frames) in managed_roles()
                .zip(&mut assets_to_apply)
                .zip(static_fallbacks)
            {
                if let Some(frames) = frames {
                    let (filename, bytes) = encode_role(role, stem, frames)?;
                    let value = write_cursor_file(&assets, &filename, &bytes)?;
                    load_cursor(app, role, "cur", &assets.join(&filename))?;
                    write_reg_value(key.0, role, &value)?;
                    verify_reg_value(key.0, role, Some(&value))?;
                    *active = Some(value);
                }
            }
            reload_system_cursors()
                .inspect_err(|retry| {
                    record(app, &format!("refresh.failed mode=static {retry}"));
                })
                .map_err(|retry| format!("{error}; static retry: {retry}"))?;
            record(app, "refresh.ok mode=static");
        } else {
            record(app, "refresh.ok mode=preferred");
        }
        Ok::<(), String>(())
    })();
    if let Err(error) = result {
        record(app, "apply.rollback.begin");
        match restore_from_backup(&backup, &assets, |event| record(app, event)) {
            Ok(Some(refresh)) => {
                return Err(format!(
                    "{error}; original registry values restored, cursor refresh failed: {refresh}"
                ))
            }
            Ok(None) => return Err(error),
            Err(restore) => {
                record(app, "apply.rollback.failed stage=registry");
                return Err(format!("{error}; registry restore failed: {restore}"));
            }
        }
    }
    record(app, "apply.ok");
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(900));
        let state = handle.state::<crate::AppState>();
        if !state
            .settings
            .lock()
            .is_ok_and(|settings| settings.cursor_enabled)
        {
            return;
        }
        let Ok(key) = open_cursors_key(KEY_QUERY_VALUE) else {
            record(&handle, "readback.failed stage=open");
            return;
        };
        for ((role, _), expected) in managed_roles().zip(assets_to_apply) {
            if let Some(expected) = expected {
                let status = match read_reg_value(key.0, role) {
                    Ok(Some(value))
                        if value.kind == expected.kind && value.bytes == expected.bytes =>
                    {
                        "ok"
                    }
                    Ok(_) => "changed",
                    Err(_) => "failed",
                };
                record(&handle, &format!("readback.{status} role={role}"));
            }
        }
    });
    Ok(())
}

pub fn restore_cursors(app: &AppHandle) -> Result<(), String> {
    let _operation = CURSOR_OPERATION
        .lock()
        .map_err(|_| "cursor operation lock poisoned")?;
    claim_cursor_session(app)?;
    match restore_from_backup(&backup_path(app), &cursor_assets_dir(app), |event| {
        record(app, event)
    }) {
        Ok(Some(error)) => Err(format!(
            "Original registry values restored, but Windows could not refresh the pointer: {error}"
        )),
        Ok(None) => Ok(()),
        Err(error) => {
            record(app, "restore.failed stage=registry");
            Err(error)
        }
    }
}

/// Restore persisted values first, then try refreshing the interactive desktop.
/// A refresh warning alone does not block uninstallation once registry read-back succeeds.
pub fn restore_from_backup(
    path: &Path,
    assets: &Path,
    log: impl Fn(&str),
) -> Result<Option<String>, String> {
    let raw = match fs::read(path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("read cursor backup: {error}")),
    };
    let snapshot = parse_snapshot(&raw)?;
    let key = open_cursors_key(KEY_QUERY_VALUE | KEY_SET_VALUE)?;
    for (role, stem) in managed_roles() {
        if snapshot.contains_key(role)
            && read_reg_value(key.0, role)?
                .is_some_and(|value| is_managed_value(&value, stem, assets, path))
        {
            restore_role(key.0, role, &snapshot)?;
            verify_reg_value(key.0, role, snapshot[role].as_ref())?;
            log(&format!("restore.registry.ok role={role}"));
        }
    }
    drop(key);
    log("restore.registry.complete");
    let refresh = reload_system_cursors().err();
    if let Some(error) = &refresh {
        log(&format!("restore.refresh.failed {error}"));
    } else {
        log("restore.refresh.ok");
    }
    fs::remove_file(path).map_err(|error| format!("remove cursor backup: {error}"))?;
    Ok(refresh)
}

fn restore_role(key: HKEY, role: &str, snapshot: &CursorSnapshot) -> Result<(), String> {
    match snapshot
        .get(role)
        .ok_or_else(|| format!("missing cursor backup for {role}"))?
    {
        Some(value) => write_reg_value(key, role, value),
        None => delete_reg_value(key, role),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn windows_accepts_static_fallback_and_rejects_corrupt_cursor() {
        let path = std::env::temp_dir().join(format!("taenggeu-test-{}.cur", std::process::id()));
        let frame = CursorRgbaFrame {
            width: 32,
            height: 32,
            hotspot_x: 3,
            hotspot_y: 4,
            rgba: [241, 218, 158, 255].repeat(32 * 32),
        };
        let bytes = encode_cur(&[frame]).unwrap();
        fs::write(&path, bytes).unwrap();
        let valid = probe_cursor_file(&path);
        let invalid_path = path.with_extension("invalid.cur");
        fs::write(&invalid_path, b"not a cursor").unwrap();
        let invalid = probe_cursor_file(&invalid_path);
        fs::remove_file(path).unwrap();
        fs::remove_file(invalid_path).unwrap();
        assert_eq!(valid, Ok(()));
        assert!(invalid.is_err());
    }
}
