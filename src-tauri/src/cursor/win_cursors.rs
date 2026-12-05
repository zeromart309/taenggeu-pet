use super::win_encoder::{encode_ani, encode_cur};
use super::BakedCursorPack;
use crate::config::config_dir;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs::{self, File, OpenOptions};
use std::path::{Path, PathBuf};
use std::ptr::null_mut;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use windows_sys::Win32::Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS};
use windows_sys::Win32::System::Registry::{
    RegCloseKey, RegDeleteValueW, RegOpenKeyExW, RegQueryValueExW, RegSetValueExW, HKEY,
    HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, REG_SZ, REG_VALUE_TYPE,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    SystemParametersInfoW, SPIF_SENDCHANGE, SPIF_UPDATEINIFILE, SPI_SETCURSORS,
};

const CURSORS_REG_SUBKEY: &str = "Control Panel\\Cursors";
const MANAGED_ROLES: [&str; 5] = ["Arrow", "Hand", "Wait", "AppStarting", "IBeam"];

static CURSOR_SESSION: Mutex<Option<File>> = Mutex::new(None);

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

#[derive(Serialize, Deserialize)]
struct RegistryValue {
    kind: REG_VALUE_TYPE,
    bytes: Vec<u8>,
}

fn is_managed_value(value: &RegistryValue, dir: &Path) -> bool {
    if value.kind != REG_SZ {
        return false;
    }
    let words: Vec<_> = value
        .bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .take_while(|&word| word != 0)
        .collect();
    let path = String::from_utf16_lossy(&words);
    let path = Path::new(&path);
    path.parent() == Some(dir)
        && path.file_name().is_some_and(|name| {
            matches!(
                name.to_str(),
                Some(
                    "taenggeu-arrow.cur"
                        | "taenggeu-hand.cur"
                        | "taenggeu-wait.cur"
                        | "taenggeu-wait.ani"
                        | "taenggeu-appstarting.cur"
                        | "taenggeu-appstarting.ani"
                        | "taenggeu-text.cur"
                )
            )
        })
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
    let ok = unsafe {
        SystemParametersInfoW(
            SPI_SETCURSORS,
            0,
            null_mut(),
            SPIF_UPDATEINIFILE | SPIF_SENDCHANGE,
        )
    };
    if ok == 0 {
        return Err("SystemParametersInfoW(SPI_SETCURSORS) failed".into());
    }
    Ok(())
}

fn snapshot_if_needed(app: &AppHandle) -> Result<(), String> {
    let path = backup_path(app);
    if path.exists() {
        return read_snapshot(&path).map(|_| ());
    }
    let key = open_cursors_key(KEY_QUERY_VALUE)?;
    let mut snapshot = BTreeMap::new();
    for role in MANAGED_ROLES {
        let current = read_reg_value(key.0, role)?;
        snapshot.insert(role.to_string(), current);
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("create backup dir: {e}"))?;
    }
    let json = serde_json::to_string_pretty(&snapshot)
        .map_err(|e| format!("serialize cursor backup: {e}"))?;
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, json).map_err(|e| format!("write cursor backup tmp: {e}"))?;
    fs::rename(&tmp, &path).map_err(|e| format!("rename cursor backup: {e}"))?;
    Ok(())
}

fn write_cursor_file(dir: &Path, filename: &str, bytes: &[u8]) -> Result<String, String> {
    let target = dir.join(filename);
    fs::write(&target, bytes).map_err(|e| format!("write cursor file {filename}: {e}"))?;
    Ok(target.to_string_lossy().into_owned())
}

pub fn apply_pack(
    app: &AppHandle,
    pack: &BakedCursorPack,
    keep_text_beam: bool,
) -> Result<(), String> {
    claim_cursor_session(app)?;
    snapshot_if_needed(app)?;
    let dir = cursor_assets_dir(app);
    fs::create_dir_all(&dir).map_err(|e| format!("create cursor assets dir: {e}"))?;

    let arrow_bytes = encode_cur(&pack.arrow_frames)?;
    let hand_bytes = encode_cur(&pack.hand_frames)?;
    let (wait_name, wait_bytes) = if pack.wait_frames.len() > 1 {
        ("taenggeu-wait.ani", encode_ani(&pack.wait_frames, 10)?)
    } else {
        ("taenggeu-wait.cur", encode_cur(&pack.wait_frames)?)
    };
    let (app_name, app_bytes) = if pack.app_starting_frames.len() > 1 {
        (
            "taenggeu-appstarting.ani",
            encode_ani(&pack.app_starting_frames, 10)?,
        )
    } else if !pack.app_starting_frames.is_empty() {
        (
            "taenggeu-appstarting.cur",
            encode_cur(&pack.app_starting_frames)?,
        )
    } else {
        ("taenggeu-appstarting.cur", arrow_bytes.clone())
    };

    let arrow_path = write_cursor_file(&dir, "taenggeu-arrow.cur", &arrow_bytes)?;
    let hand_path = write_cursor_file(&dir, "taenggeu-hand.cur", &hand_bytes)?;
    let wait_path = write_cursor_file(&dir, wait_name, &wait_bytes)?;
    let app_path = write_cursor_file(&dir, app_name, &app_bytes)?;

    let text_path = if keep_text_beam {
        None
    } else {
        let text = encode_cur(&pack.text_frames)?;
        Some(write_cursor_file(&dir, "taenggeu-text.cur", &text)?)
    };

    let result = (|| {
        let key = open_cursors_key(KEY_QUERY_VALUE | KEY_SET_VALUE)?;
        for (role, path) in MANAGED_ROLES.into_iter().zip([
            Some(arrow_path),
            Some(hand_path),
            Some(wait_path),
            Some(app_path),
            text_path,
        ]) {
            let Some(path) = path else {
                if read_reg_value(key.0, role)?.is_some_and(|value| is_managed_value(&value, &dir))
                {
                    let snapshot = read_snapshot(&backup_path(app))?;
                    restore_role(key.0, role, &snapshot)?;
                }
                continue;
            };
            let bytes = wide(&path).into_iter().flat_map(u16::to_le_bytes).collect();
            write_reg_value(
                key.0,
                role,
                &RegistryValue {
                    kind: REG_SZ,
                    bytes,
                },
            )?;
        }
        reload_system_cursors()
    })();
    if let Err(error) = result {
        restore_cursors(app).map_err(|restore| format!("{error}; restore failed: {restore}"))?;
        return Err(error);
    }
    Ok(())
}

pub fn restore_cursors(app: &AppHandle) -> Result<(), String> {
    claim_cursor_session(app)?;
    restore_from_backup(&backup_path(app), &cursor_assets_dir(app))
}

pub fn restore_from_backup(path: &Path, assets: &Path) -> Result<(), String> {
    let raw = match fs::read(path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(format!("read cursor backup: {error}")),
    };
    let snapshot = parse_snapshot(&raw)?;
    let key = open_cursors_key(KEY_QUERY_VALUE | KEY_SET_VALUE)?;
    for role in MANAGED_ROLES {
        if read_reg_value(key.0, role)?.is_some_and(|value| is_managed_value(&value, assets)) {
            restore_role(key.0, role, &snapshot)?;
        }
    }
    reload_system_cursors()?;
    fs::remove_file(path).map_err(|error| format!("remove cursor backup: {error}"))
}

fn read_snapshot(path: &Path) -> Result<BTreeMap<String, Option<RegistryValue>>, String> {
    let raw = fs::read(path).map_err(|error| format!("read cursor backup: {error}"))?;
    parse_snapshot(&raw)
}

fn parse_snapshot(raw: &[u8]) -> Result<BTreeMap<String, Option<RegistryValue>>, String> {
    let snapshot: BTreeMap<_, _> =
        serde_json::from_slice(raw).map_err(|error| format!("parse cursor backup: {error}"))?;
    if MANAGED_ROLES
        .iter()
        .any(|role| !snapshot.contains_key(*role))
    {
        return Err("incomplete cursor backup".into());
    }
    Ok(snapshot)
}

fn restore_role(
    key: HKEY,
    role: &str,
    snapshot: &BTreeMap<String, Option<RegistryValue>>,
) -> Result<(), String> {
    match snapshot
        .get(role)
        .ok_or_else(|| format!("missing cursor backup for {role}"))?
    {
        Some(value) => write_reg_value(key, role, value),
        None => delete_reg_value(key, role),
    }
}
