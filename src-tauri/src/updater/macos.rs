use super::{
    download, emit, https_url, safe_filename, verify_sha256, AppHandle, TempDownload, UpdateInfo,
};
use std::{ffi::CString, fs, os::unix::ffi::OsStrExt, path::PathBuf};
use tauri_plugin_updater::UpdaterExt;

#[cfg(target_arch = "aarch64")]
pub(super) const MANIFEST_TARGET: &str = "darwin-aarch64";
#[cfg(target_arch = "x86_64")]
pub(super) const MANIFEST_TARGET: &str = "darwin-x86_64";

pub(crate) fn configure<R: tauri::Runtime>(
    builder: tauri::Builder<R>,
    mut context: tauri::Context<R>,
) -> (tauri::Builder<R>, tauri::Context<R>) {
    if let Some(key) = public_key() {
        context.config_mut().plugins.0.insert(
            "updater".into(),
            serde_json::json!({ "pubkey": key, "requireSignedVersion": true }),
        );
        return (
            builder.plugin(tauri_plugin_updater::Builder::new().build()),
            context,
        );
    }
    (builder, context)
}

pub(super) fn public_key() -> Option<&'static str> {
    option_env!("TAENGGEU_UPDATER_PUBLIC_KEY")
        .map(str::trim)
        .filter(|key| !key.is_empty())
}

pub(super) fn installed_bundle() -> Result<PathBuf, String> {
    let app_error =
        || "Move TaenggeuPet to a writable application folder before updating".to_owned();
    let exe = std::env::current_exe()
        .and_then(fs::canonicalize)
        .map_err(|_| app_error())?;
    let macos = exe
        .parent()
        .filter(|path| path.ends_with("Contents/MacOS"))
        .ok_or_else(app_error)?;
    let contents = macos.parent().ok_or_else(app_error)?;
    let bundle = contents
        .parent()
        .filter(|path| path.extension().is_some_and(|ext| ext == "app"))
        .ok_or_else(app_error)?;
    if !contents.join("Info.plist").is_file()
        || bundle
            .components()
            .any(|part| part.as_os_str() == "AppTranslocation")
    {
        return Err(app_error());
    }
    for directory in [bundle, bundle.parent().ok_or_else(app_error)?] {
        let path = CString::new(directory.as_os_str().as_bytes()).map_err(|_| app_error())?;
        if unsafe { libc::access(path.as_ptr(), libc::W_OK | libc::X_OK) } != 0 {
            return Err(app_error());
        }
    }
    Ok(exe)
}

pub(super) async fn install(
    app: &AppHandle,
    info: &UpdateInfo,
    endpoint: tauri::Url,
) -> Result<(), &'static str> {
    let executable = installed_bundle().map_err(|_| "location")?;
    let key = public_key().ok_or("manual")?;
    let fetch_url =
        https_url(info.download_url.as_deref().ok_or("manual")?).map_err(|_| "manual")?;
    let filename =
        safe_filename(info.asset_name.as_deref().ok_or("manual")?).map_err(|_| "manual")?;
    let signature = info.signature.as_deref().ok_or("manual")?;
    let updater = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|_| "manual")?
        .executable_path(executable)
        .target(MANIFEST_TARGET)
        .pubkey(key)
        .build()
        .map_err(|_| "manual")?;
    // Use the same backend-fetched asset and version checked by the command.
    // restore_update requires the minisign trusted comment to bind that version.
    let update = updater
        .restore_update(serde_json::json!({
            "version": info.latest_version,
            "url": fetch_url.as_str(),
            "signature": signature,
        }))
        .map_err(|_| "manual")?
        .ok_or("manual")?;
    emit(app, "downloading", "Downloading update", Some(info.clone()));
    let worker_app = app.clone();
    let info = info.clone();
    let filename = filename.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let temp = TempDownload::new().map_err(|_| "storage")?;
        let path = temp.directory.join(filename);
        download(&worker_app, &fetch_url, &path)?;
        emit(
            &worker_app,
            "verifying",
            "Verifying the signed macOS update",
            Some(info.clone()),
        );
        let bytes = fs::read(path).map_err(|_| "storage")?;
        let digest = info.asset_sha256.as_deref().ok_or("manual")?;
        verify_sha256(bytes.as_slice(), digest).map_err(|_| "digest")?;
        update.verify(&bytes).map_err(|_| "signature")?;
        installed_bundle().map_err(|_| "location")?;
        emit(
            &worker_app,
            "installing",
            "Installing the macOS update",
            Some(info),
        );
        update.install(&bytes).map_err(|_| "replace")?;
        Ok::<(), &'static str>(())
    })
    .await
    .map_err(|_| "internal")??;
    emit(app, "restarting", "Restarting", None);
    app.request_restart();
    Ok(())
}
