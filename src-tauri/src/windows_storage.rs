// Never recurse through the profile. Cookies, IndexedDB, logs, update staging,
// user content and even the cache indexes are outside the size estimate.
use std::{fs, io, path::Path};

fn cache_entry(name: &str) -> bool {
    let hex = |s: &str| s.bytes().all(|b| b.is_ascii_hexdigit());
    match name.split_once('_') {
        Some((hash, "0" | "1" | "s")) => hash.len() == 16 && hex(hash),
        Some(("f", id)) => id.len() == 6 && hex(id),
        _ => false,
    }
}

fn regular(meta: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return false;
        }
    }
    !meta.is_symlink()
}

fn cache_bytes(root: &Path) -> io::Result<u64> {
    let mut total = 0u64;
    for relative in ["Cache/Cache_Data", "Code Cache/js", "Code Cache/wasm"] {
        let mut dir = root.to_owned();
        let mut available = true;
        for component in std::iter::once("").chain(relative.split('/')) {
            dir.push(component);
            match fs::symlink_metadata(&dir) {
                Ok(meta) if regular(&meta) && meta.is_dir() => (),
                Ok(_) => return Err(io::Error::other("Unsafe cache directory")),
                Err(e) if e.kind() == io::ErrorKind::NotFound => {
                    available = false;
                    break;
                }
                Err(e) => return Err(e),
            }
        }
        if !available {
            continue;
        }
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            if !entry.file_name().to_str().is_some_and(cache_entry) {
                continue;
            }
            let Ok(meta) = fs::symlink_metadata(entry.path()) else {
                continue;
            };
            if !regular(&meta) || !meta.is_file() {
                continue;
            }

            total = total.saturating_add(meta.len());
        }
    }
    Ok(total)
}

// Use the active profile, including the isolated administrator profile. WebView2
// owns the live cache and its indexes. Never unlink files underneath it.
#[cfg(windows)]
async fn web_cache(window: &tauri::WebviewWindow, clear: bool) -> Result<u64, String> {
    use webview2_com::{
        take_pwstr, ClearBrowsingDataCompletedHandler, Microsoft::Web::WebView2::Win32::*,
    };
    use windows::core::{Interface, PWSTR};
    let (send, receive) = std::sync::mpsc::channel();
    window
        .with_webview(move |view| {
            let result = (|| -> windows::core::Result<()> {
                // COM objects stay on the WebView thread. Only the owned profile path crosses threads.
                unsafe {
                    let profile = view
                        .controller()
                        .CoreWebView2()?
                        .cast::<ICoreWebView2_13>()?
                        .Profile()?;
                    let mut raw = PWSTR::null();
                    profile.ProfilePath(&mut raw)?;
                    let path = take_pwstr(raw);
                    if !clear {
                        let _ = send.send(Ok(path));
                        return Ok(());
                    }
                    let done = send.clone();
                    profile.cast::<ICoreWebView2Profile2>()?.ClearBrowsingData(
                        COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE,
                        &ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                            let _ = done.send(result.map(|_| path).map_err(|e| e.to_string()));
                            Ok(())
                        })),
                    )
                }
            })();
            if let Err(error) = result {
                let _ = send.send(Err(error.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = receive
            .recv_timeout(std::time::Duration::from_secs(30))
            .map_err(|e| e.to_string())??;
        if !Path::new(&path).is_absolute() {
            return Err("Invalid WebView profile".into());
        }
        cache_bytes(Path::new(&path)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(windows)]
#[tauri::command]
pub(crate) async fn manage_storage(
    window: tauri::WebviewWindow,
    action: String,
) -> Result<u64, String> {
    use tauri::Manager;
    crate::ensure_settings_window(&window)?;
    let paths = window.app_handle().path();
    if matches!(action.as_str(), "measure" | "clear") {
        return web_cache(&window, action == "clear").await;
    }
    let data = paths.app_config_dir().map_err(|e| e.to_string())?;
    let logs = paths.app_log_dir().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let folder = match action.as_str() {
            "data" => data,
            "logs" => logs,
            _ => return Err("Unknown storage action".to_owned()),
        };
        fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let windows = std::env::var_os("SystemRoot").ok_or("Missing Windows directory")?;
        std::process::Command::new(Path::new(&windows).join("explorer.exe"))
            .arg(folder)
            .spawn()
            .map_err(|e| e.to_string())?;
        Ok(0)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn counts_only_disposable_files() {
        let root = std::env::temp_dir().join(format!("tg-storage-{}", std::process::id()));
        fs::create_dir(&root).unwrap();
        let dir = root.join("Cache/Cache_Data");
        fs::create_dir_all(&dir).unwrap();
        let entry = "0123456789abcdef_0";
        fs::write(dir.join(entry), b"abc").unwrap();
        fs::write(dir.join("index"), b"keep").unwrap();
        fs::write(root.join(entry), b"keep").unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join(entry), dir.join("f_abcd12")).unwrap();
        assert_eq!(cache_bytes(&root).unwrap(), 3);

        assert!(dir.join("index").exists() && root.join(entry).exists());
        fs::remove_dir_all(root).unwrap();
    }
}
