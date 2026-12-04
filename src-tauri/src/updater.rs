use serde::{Deserialize, Serialize};
use std::{
    cmp::Ordering,
    fs,
    path::{Path, PathBuf},
    process::{Command, Output},
    sync::{Mutex, OnceLock},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Url};

pub const DEFAULT_RELEASE_API: &str = "https://taenggeu-pet.pages.dev/releases/latest.json";
pub const RELEASE_PAGE_URL: &str = "https://taenggeu-pet.pages.dev/download.html";
const PROGRESS_EVENT: &str = "taeng-update-progress";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    pub asset_name: Option<String>,
    pub download_url: Option<String>,
    pub asset_sha256: Option<String>,
    pub asset_size: Option<u64>,
    pub install_kind: String,
    pub notes_summary: String,
}

#[derive(Clone, Debug, Serialize)]
pub struct UpdateProgressEvent {
    pub stage: &'static str,
    pub message: String,
    pub info: Option<UpdateInfo>,
}

static CACHE: OnceLock<Mutex<Option<UpdateInfo>>> = OnceLock::new();

#[derive(Deserialize)]
struct Release {
    #[serde(alias = "version", alias = "latest_version", alias = "latestVersion")]
    tag_name: String,
    #[serde(default, alias = "release_url", alias = "releaseUrl")]
    html_url: Option<String>,
    #[serde(default, alias = "notes")]
    body: Option<String>,
    #[serde(default)]
    assets: Vec<ReleaseAsset>,
    #[serde(flatten)]
    asset: FlatAsset,
}

#[derive(Deserialize)]
struct FlatAsset {
    #[serde(default, alias = "assetName", alias = "filename")]
    asset_name: Option<String>,
    #[serde(default, alias = "downloadUrl", alias = "url")]
    download_url: Option<String>,
    #[serde(default, alias = "assetSha256", alias = "sha256", alias = "digest")]
    asset_sha256: Option<String>,
    #[serde(default, alias = "assetSize", alias = "size")]
    asset_size: Option<u64>,
}

#[derive(Deserialize)]
struct ReleaseAsset {
    #[serde(alias = "filename")]
    name: String,
    #[serde(alias = "url", alias = "download_url", alias = "downloadUrl")]
    browser_download_url: String,
    #[serde(default, alias = "sha256")]
    digest: Option<String>,
    #[serde(default)]
    size: Option<u64>,
}

type VersionCore = (u64, u64, u64);

fn version_parts(raw: &str) -> Option<(VersionCore, Option<&str>)> {
    let raw = raw.trim().trim_start_matches(['v', 'V']);
    let (version, build) = raw.split_once('+').unwrap_or((raw, ""));
    let (core, pre) = version
        .split_once('-')
        .map_or((version, None), |(core, pre)| (core, Some(pre)));
    let valid_identifiers = |value: &str, prerelease: bool| {
        value.split('.').all(|id| {
            !id.is_empty()
                && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                && !(prerelease
                    && id.len() > 1
                    && id.starts_with('0')
                    && id.bytes().all(|b| b.is_ascii_digit()))
        })
    };
    if (raw.contains('+') && !valid_identifiers(build, false))
        || pre.is_some_and(|value| !valid_identifiers(value, true))
    {
        return None;
    }

    let mut parts = core.split('.');
    let mut next_number = || {
        let part = parts.next()?;
        if !part.bytes().all(|b| b.is_ascii_digit()) || (part.len() > 1 && part.starts_with('0')) {
            return None;
        }
        part.parse::<u64>().ok()
    };
    let numbers = (next_number()?, next_number()?, next_number()?);
    parts.next().is_none().then_some((numbers, pre))
}

#[cfg_attr(not(test), allow(dead_code))]
pub fn parse_semver(raw: &str) -> (u64, u64, u64) {
    version_parts(raw).map_or((0, 0, 0), |(core, _)| core)
}

fn compare_prerelease(left: Option<&str>, right: Option<&str>) -> Ordering {
    match (left, right) {
        (None, None) => Ordering::Equal,
        (None, Some(_)) => Ordering::Greater,
        (Some(_), None) => Ordering::Less,
        (Some(left), Some(right)) => {
            let compare_identifier = |left: &str, right: &str| match (
                left.bytes().all(|b| b.is_ascii_digit()),
                right.bytes().all(|b| b.is_ascii_digit()),
            ) {
                (true, true) => left.len().cmp(&right.len()).then_with(|| left.cmp(right)),
                (true, false) => Ordering::Less,
                (false, true) => Ordering::Greater,
                (false, false) => left.cmp(right),
            };
            left.split('.')
                .zip(right.split('.'))
                .map(|(l, r)| compare_identifier(l, r))
                .find(|result| *result != Ordering::Equal)
                .unwrap_or_else(|| left.split('.').count().cmp(&right.split('.').count()))
        }
    }
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    let (Some((latest, latest_pre)), Some((current, current_pre))) =
        (version_parts(latest), version_parts(current))
    else {
        return false;
    };
    latest
        .cmp(&current)
        .then_with(|| compare_prerelease(latest_pre, current_pre))
        .is_gt()
}

pub fn extract_sha256(digest: &Option<String>) -> Option<String> {
    let digest = digest.as_deref()?.trim();
    let hex = match digest.split_once(':') {
        Some((algorithm, hex)) if algorithm.eq_ignore_ascii_case("sha256") => hex.trim(),
        Some(_) => return None,
        None => digest,
    };
    (hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()))
        .then(|| hex.to_ascii_lowercase())
}

fn https_url(raw: &str) -> Result<Url, String> {
    let authority = raw
        .strip_prefix("https://")
        .unwrap_or_default()
        .split(['/', '?', '#'])
        .next()
        .unwrap_or_default();
    if authority.is_empty()
        || authority.contains('@')
        || raw
            .bytes()
            .any(|b| b.is_ascii_whitespace() || b.is_ascii_control() || b == b'\\')
    {
        return Err("Update URL must use HTTPS".into());
    }
    let url = Url::parse(raw).map_err(|_| "Invalid update URL")?;
    if url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.fragment().is_some()
    {
        return Err("Invalid update URL".into());
    }
    Ok(url)
}

fn safe_filename(name: &str) -> Result<&str, String> {
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit());
    if name.len() > 200
        || reserved
        || !name.starts_with(|c: char| c.is_ascii_alphanumeric())
        || name.ends_with('.')
        || !name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
    {
        return Err("Invalid update filename".into());
    }
    Ok(name)
}

fn detect_install_kind() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", _) => "macos-app",
        ("windows", "x86_64") => {
            let installed = std::env::current_exe()
                .ok()
                .is_some_and(|exe| exe.with_file_name("uninstall.exe").is_file());
            if installed {
                "windows-nsis"
            } else {
                "windows-portable"
            }
        }
        _ => "manual",
    }
}

fn select_asset<'a>(
    assets: &'a [ReleaseAsset],
    install_kind: &str,
) -> Option<(&'a ReleaseAsset, &'static str)> {
    let candidates: &[(&str, &str)] = match install_kind {
        "macos-app" => &[
            ("-macos-universal.app.tar.gz", "macos-app"),
            ("-macos-universal.dmg", "macos-app"),
        ],
        "windows-nsis" => &[
            ("-setup.exe", "windows-nsis"),
            ("-windows-x64.exe", "windows-portable"),
        ],
        "windows-portable" => &[
            ("-windows-x64.exe", "windows-portable"),
            ("-setup.exe", "windows-nsis"),
        ],
        _ => return None,
    };
    for &(suffix, kind) in candidates {
        if let Some(asset) = assets.iter().find(|asset| {
            asset.name.to_ascii_lowercase().ends_with(suffix)
                && safe_filename(&asset.name).is_ok()
                && https_url(&asset.browser_download_url).is_ok()
        }) {
            return Some((asset, kind));
        }
    }
    None
}

fn release_info(
    mut release: Release,
    current_version: String,
    install_kind: &str,
) -> Result<UpdateInfo, String> {
    let latest_version = release
        .tag_name
        .trim()
        .trim_start_matches(['v', 'V'])
        .to_owned();
    if version_parts(&latest_version).is_none() {
        return Err("Release contains an invalid version".into());
    }
    if let (Some(name), Some(browser_download_url)) =
        (release.asset.asset_name, release.asset.download_url)
    {
        release.assets.push(ReleaseAsset {
            name,
            browser_download_url,
            digest: release.asset.asset_sha256,
            size: release.asset.asset_size,
        });
    }
    let selected = select_asset(&release.assets, install_kind);
    let asset = selected.map(|(asset, _)| asset);
    let asset_sha256 = asset.and_then(|asset| extract_sha256(&asset.digest));
    if asset.is_some_and(|asset| asset.digest.is_some()) && asset_sha256.is_none() {
        return Err("Release contains an invalid asset SHA-256 digest".into());
    }
    Ok(UpdateInfo {
        has_update: is_newer_version(&latest_version, &current_version),
        latest_version,
        current_version,
        release_url: release
            .html_url
            .as_deref()
            .and_then(|url| https_url(url).ok())
            .map_or_else(|| RELEASE_PAGE_URL.into(), |url| url.to_string()),
        asset_name: asset.map(|asset| asset.name.clone()),
        download_url: asset.map(|asset| asset.browser_download_url.clone()),
        asset_sha256,
        asset_size: asset.and_then(|asset| asset.size),
        install_kind: selected.map_or(install_kind, |(_, kind)| kind).to_string(),
        notes_summary: release
            .body
            .unwrap_or_default()
            .trim()
            .chars()
            .take(500)
            .collect(),
    })
}

fn run(mut command: Command, action: &str) -> Result<Output, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().map_err(|err| format!("{action}: {err}"))?;
    if !output.status.success() {
        return Err(format!("{action} failed ({})", output.status));
    }
    Ok(output)
}

#[cfg(not(target_os = "windows"))]
fn fetch(url: &Url, path: &Path, metadata: bool) -> Result<(), String> {
    let mut command = Command::new("curl");
    command.args([
        "--disable",
        "--globoff",
        "--fail",
        "--silent",
        "--show-error",
        "--location",
        "--max-redirs",
        "5",
        "--proto",
        "=https",
        "--proto-redir",
        "=https",
        "--connect-timeout",
        "10",
        "--user-agent",
        "TaenggeuPet Updater",
    ]);
    if metadata {
        command.args(["--max-time", "20", "--max-filesize", "2097152"]);
    } else {
        command.args(["--max-time", "600"]);
    }
    command
        .arg("--output")
        .arg(path)
        .arg("--url")
        .arg(url.as_str());
    run(command, "Fetching update").map(|_| ())
}

#[cfg(target_os = "windows")]
fn powershell(script: &str) -> Command {
    let mut command = Command::new("powershell.exe");
    command.args(["-NoProfile", "-NonInteractive", "-Command", script]);
    command
}

#[cfg(target_os = "windows")]
fn fetch(url: &Url, path: &Path, metadata: bool) -> Result<(), String> {
    // Check every redirect before opening the connection.
    let mut command = powershell(
        r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Net.Http
$handler = [Net.Http.HttpClientHandler]::new()
$handler.AllowAutoRedirect = $false
$client = [Net.Http.HttpClient]::new($handler)
$client.DefaultRequestHeaders.UserAgent.ParseAdd('TaenggeuPet-Updater')
$timeout = [Threading.CancellationTokenSource]::new([TimeSpan]::FromSeconds([int]$env:TAENG_FETCH_TIMEOUT))
try {
    $uri = [Uri]$env:TAENG_FETCH_URL
    for ($hop = 0; $hop -le 5; $hop++) {
        if ($uri.Scheme -ne 'https' -or $uri.UserInfo) { throw 'Invalid update redirect' }
        $response = $client.GetAsync($uri, [Net.Http.HttpCompletionOption]::ResponseHeadersRead, $timeout.Token).GetAwaiter().GetResult()
        try {
            $status = [int]$response.StatusCode
            if ($status -in @(301, 302, 303, 307, 308)) {
                if (!$response.Headers.Location -or $hop -eq 5) { throw 'Invalid update redirect' }
                $uri = [Uri]::new($uri, $response.Headers.Location)
                continue
            }
            $null = $response.EnsureSuccessStatusCode()
            $source = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
            $target = [IO.File]::Open($env:TAENG_FETCH_PATH, [IO.FileMode]::CreateNew)
            try {
                $buffer = [byte[]]::new(65536)
                while (($count = $source.ReadAsync($buffer, 0, $buffer.Length, $timeout.Token).GetAwaiter().GetResult()) -gt 0) {
                    if ($env:TAENG_FETCH_TIMEOUT -eq '20' -and $target.Length + $count -gt 2097152) {
                        throw 'Update metadata exceeds size limit'
                    }
                    $target.Write($buffer, 0, $count)
                }
            } finally { $target.Dispose() }
            break
        } finally { $response.Dispose() }
    }
} finally {
    $timeout.Dispose()
    $client.Dispose()
}
"#,
    );
    command
        .env("TAENG_FETCH_URL", url.as_str())
        .env("TAENG_FETCH_PATH", path)
        .env("TAENG_FETCH_TIMEOUT", if metadata { "20" } else { "600" });
    run(command, "Fetching update").map(|_| ())
}

#[cfg(target_os = "windows")]
fn file_sha256(path: &Path) -> Result<String, String> {
    use sha2::{Digest, Sha256};
    use std::io::Read;

    let mut file = fs::File::open(path).map_err(|err| format!("Opening update: {err}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 16 * 1024];
    loop {
        let length = file
            .read(&mut buffer)
            .map_err(|err| format!("Reading update for SHA-256: {err}"))?;
        if length == 0 {
            break;
        }
        hasher.update(&buffer[..length]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

#[cfg(not(target_os = "windows"))]
fn file_sha256(path: &Path) -> Result<String, String> {
    let command = {
        let mut command = if cfg!(target_os = "macos") {
            let mut shasum = Command::new("shasum");
            shasum.args(["-a", "256"]);
            shasum
        } else {
            Command::new("sha256sum")
        };
        // Hash stdin so the utility does not escape or print the file path.
        command.stdin(fs::File::open(path).map_err(|err| format!("Opening update: {err}"))?);
        command
    };
    let output = run(command, "Calculating update SHA-256")?;
    let digest = String::from_utf8_lossy(&output.stdout)
        .split_ascii_whitespace()
        .next()
        .map(str::to_owned);
    extract_sha256(&digest).ok_or_else(|| "Invalid SHA-256 tool output".into())
}

struct TempDownload {
    directory: PathBuf,
    keep: bool,
}

impl TempDownload {
    fn new() -> Result<Self, String> {
        static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let sequence = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let directory = std::env::temp_dir().join(format!(
            "taeng-update-{}-{now}-{sequence}",
            std::process::id()
        ));
        let mut builder = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder
            .create(&directory)
            .map_err(|err| format!("Creating update directory: {err}"))?;
        Ok(Self {
            directory,
            keep: false,
        })
    }
}

impl Drop for TempDownload {
    fn drop(&mut self) {
        if !self.keep {
            let _ = fs::remove_dir_all(&self.directory);
        }
    }
}

fn check_release(current_version: String) -> Result<UpdateInfo, String> {
    let endpoint = std::env::var("TAENGGEU_UPDATE_URL").unwrap_or_else(|_| {
        option_env!("TAENGGEU_UPDATE_URL")
            .unwrap_or(DEFAULT_RELEASE_API)
            .into()
    });
    let url = https_url(&endpoint)?;
    let temp = TempDownload::new()?;
    let path = temp.directory.join("release.json");
    fetch(&url, &path, true)?;
    use std::io::Read;
    const MAX_METADATA: u64 = 2 * 1024 * 1024;
    let mut bytes = Vec::new();
    fs::File::open(&path)
        .and_then(|file| file.take(MAX_METADATA + 1).read_to_end(&mut bytes))
        .map_err(|err| format!("Reading update metadata: {err}"))?;
    if bytes.len() as u64 > MAX_METADATA {
        return Err("Update metadata exceeds size limit".into());
    }
    let release: Release =
        serde_json::from_slice(&bytes).map_err(|err| format!("Invalid update metadata: {err}"))?;
    let info = release_info(release, current_version, detect_install_kind())?;
    *CACHE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "Update cache unavailable")? = Some(info.clone());
    Ok(info)
}

fn emit(
    app: &AppHandle,
    stage: &'static str,
    message: impl Into<String>,
    info: Option<UpdateInfo>,
) {
    let _ = app.emit(
        PROGRESS_EVENT,
        UpdateProgressEvent {
            stage,
            message: message.into(),
            info,
        },
    );
}

fn emit_check_result(app: &AppHandle, info: &UpdateInfo) {
    let (stage, message) = if info.has_update {
        ("available", "An update is available")
    } else {
        ("up-to-date", "TaenggeuPet is up to date")
    };
    emit(app, stage, message, Some(info.clone()));
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> Result<UpdateInfo, String> {
    emit(&app, "checking", "Checking for updates", None);
    let current = app.package_info().version.to_string();
    let result = tauri::async_runtime::spawn_blocking(move || check_release(current))
        .await
        .map_err(|err| format!("Update check failed: {err}"))
        .and_then(|result| result);
    match &result {
        Ok(info) => emit_check_result(&app, info),
        Err(err) => emit(&app, "error", err, None),
    }
    result
}

#[tauri::command]
pub fn get_cached_update_info() -> Option<UpdateInfo> {
    CACHE.get()?.lock().ok()?.clone()
}

fn verify_download(path: &Path, expected: &str) -> Result<(), String> {
    if file_sha256(path)? != expected {
        return Err("Update SHA-256 mismatch".into());
    }
    Ok(())
}

fn download(
    app: &AppHandle,
    url: String,
    digest: Option<String>,
    filename: String,
) -> Result<String, String> {
    let url = https_url(&url)?;
    let filename = safe_filename(&filename)?;
    let expected = extract_sha256(&digest);
    if digest.is_some() && expected.is_none() {
        return Err("Invalid expected SHA-256 digest".into());
    }
    let mut temp = TempDownload::new()?;
    let path = temp.directory.join(filename);
    emit(app, "downloading", "Downloading update", None);
    fetch(&url, &path, false)?;
    if let Some(expected) = expected {
        emit(app, "verifying", "Verifying update SHA-256", None);
        verify_download(&path, &expected)?;
    }
    let path = path
        .into_os_string()
        .into_string()
        .map_err(|_| "Update path is not valid UTF-8")?;
    temp.keep = true;
    Ok(path)
}

#[tauri::command]
pub async fn download_and_verify_update(
    app: AppHandle,
    url: String,
    expected_sha256: Option<String>,
    filename: String,
) -> Result<String, String> {
    let worker_app = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        download(&worker_app, url, expected_sha256, filename)
    })
    .await
    .map_err(|err| format!("Update download failed: {err}"))
    .and_then(|result| result);
    match &result {
        Ok(_) => emit(&app, "downloaded", "Update downloaded", None),
        Err(err) => emit(&app, "error", err, None),
    }
    result
}

pub fn start_background_update_check(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("taeng-update-check".into())
        .spawn(move || {
            std::thread::sleep(Duration::from_secs(5));
            let current = app.package_info().version.to_string();
            if let Ok(info) = check_release(current) {
                emit_check_result(&app, &info);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_semver_core() {
        for (raw, expected) in [
            ("0.1.0", (0, 1, 0)),
            (" v12.34.56-rc.2+build.9 ", (12, 34, 56)),
            ("V1.0.999", (1, 0, 999)),
            ("", (0, 0, 0)),
            ("1.2", (0, 0, 0)),
            ("1.2.3.4", (0, 0, 0)),
            ("1.2.03", (0, 0, 0)),
            ("1.2.3-rc.01", (0, 0, 0)),
            ("18446744073709551616.0.0", (0, 0, 0)),
        ] {
            assert_eq!(parse_semver(raw), expected, "{raw}");
        }
    }

    #[test]
    fn compares_core_and_prerelease_ignoring_build() {
        for (latest, current) in [
            ("v2.0.0", "1.99.99"),
            ("1.10.0", "1.2.99"),
            ("1.2.4-alpha", "1.2.3"),
            ("1.2.3", "1.2.3-rc.12"),
            ("1.2.3-rc.10", "1.2.3-rc.2"),
            ("1.2.3-rc.beta", "1.2.3-rc.999999999999999999999"),
            ("1.2.3-rc.1", "1.2.3-rc"),
        ] {
            assert!(is_newer_version(latest, current), "{latest} > {current}");
            assert!(!is_newer_version(current, latest), "{current} < {latest}");
        }
        assert!(!is_newer_version("1.2.3+build", "1.2.3"));
        assert!(!is_newer_version("invalid", "1.2.3"));
        assert!(!is_newer_version("1.2.3", "invalid"));
    }

    #[test]
    fn normalizes_and_validates_sha256() {
        let uppercase = "A1".repeat(32);
        let expected = Some(uppercase.to_ascii_lowercase());
        assert_eq!(extract_sha256(&Some(uppercase.clone())), expected);
        assert_eq!(
            extract_sha256(&Some(format!(" SHA256: {uppercase} "))),
            expected
        );
        assert_eq!(extract_sha256(&None), None);
        for invalid in [
            "ab".into(),
            "g".repeat(64),
            format!("md5:{uppercase}"),
            format!("{uppercase}0"),
        ] {
            assert_eq!(extract_sha256(&Some(invalid)), None);
        }
    }

    fn asset(name: &str, url: &str) -> ReleaseAsset {
        ReleaseAsset {
            name: name.into(),
            browser_download_url: url.into(),
            digest: None,
            size: None,
        }
    }

    #[test]
    fn selects_and_falls_back_by_install_kind() {
        let url = "https://example.com/download";
        let assets = [
            asset("pet-macos-universal.dmg", url),
            asset(
                "pet-macos-universal.app.tar.gz",
                "http://example.com/insecure",
            ),
            asset("pet-MACOS-UNIVERSAL.APP.TAR.GZ", url),
            asset("pet-windows-x64.exe", url),
            asset("pet-setup.exe", url),
        ];
        for (kind, subset, index, selected_kind) in [
            ("macos-app", &assets[..], 2, "macos-app"),
            ("macos-app", &assets[..2], 0, "macos-app"),
            ("windows-nsis", &assets[..], 4, "windows-nsis"),
            ("windows-nsis", &assets[..4], 3, "windows-portable"),
            ("windows-portable", &assets[..], 3, "windows-portable"),
            ("windows-portable", &assets[4..], 4, "windows-nsis"),
        ] {
            let (selected, actual_kind) = select_asset(subset, kind).unwrap();
            assert_eq!(selected.name, assets[index].name);
            assert_eq!(actual_kind, selected_kind);
        }
        assert!(select_asset(&assets, "manual").is_none());
        assert!(select_asset(&assets[3..], "macos-app").is_none());
    }

    #[test]
    fn accepts_only_safe_filenames() {
        for name in ["Pet_0.2.0-setup.exe", "pet.app.tar.gz", "pet.dmg"] {
            assert_eq!(safe_filename(name), Ok(name));
        }
        for name in [
            "", ".", "..", "../x", "/x", r"..\x", r"C:\x", "x:stream", "CON.exe", "lpt1.zip",
            "NUL", "x.", ".hidden", "-option", "x y", "%2f", "x\n",
        ] {
            assert!(safe_filename(name).is_err(), "{name:?}");
        }
        assert!(safe_filename(&"a".repeat(201)).is_err());
    }

    #[test]
    fn accepts_only_safe_https_urls() {
        for url in [
            "https://example.com/pet.exe?token=abc",
            "https://example.com:8443/pet%20app.dmg",
            "https://[::1]/pet",
        ] {
            assert!(https_url(url).is_ok(), "{url}");
        }
        for url in [
            "http://example.com",
            "file:///tmp/test",
            "https://",
            "https:///example.com",
            "https://account:secret@example.com",
            "https://@example.com",
            "https://host#fragment",
            "https://bad host/path",
            "https://example.com/\nx",
            r"https://example.com\x",
        ] {
            assert!(https_url(url).is_err(), "{url:?}");
        }
    }

    #[test]
    fn reads_github_and_flat_release_metadata() {
        let digest = "a".repeat(64);
        let github = serde_json::json!({
            "tag_name": "v1.0.0", "html_url": "https://example.com/release", "body": " notes ",
            "assets": [{
                "name": "pet-setup.exe", "browser_download_url": "https://example.com/setup.exe",
                "digest": format!("sha256:{digest}"), "size": 42
            }]
        });
        let flat = serde_json::json!({
            "version": "1.0.0", "releaseUrl": "https://example.com/release", "notes": "notes",
            "assetName": "pet-setup.exe", "url": "https://example.com/setup.exe",
            "sha256": digest, "size": 42
        });
        for metadata in [github, flat] {
            let release = serde_json::from_value(metadata).unwrap();
            let info = release_info(release, "0.9.0".into(), "windows-nsis").unwrap();
            assert!(info.has_update);
            assert_eq!(info.latest_version, "1.0.0");
            assert_eq!(info.release_url, "https://example.com/release");
            assert_eq!(info.notes_summary, "notes");
            assert_eq!(info.asset_size, Some(42));
            assert_eq!(info.asset_sha256.as_deref(), Some(digest.as_str()));
            assert_eq!(info.install_kind, "windows-nsis");
        }
    }

    #[test]
    fn reads_pages_release_with_r2_assets_and_mirrors() {
        let digest = "ab".repeat(32);
        let prefix = "https://taenggeu-pet.pages.dev/api/download?file=";
        let dmg = "TaenggeuPet-0.1.0-macos-universal.dmg";
        let archive = "TaenggeuPet-0.1.0-macos-universal.app.tar.gz";
        let installer = "TaenggeuPet-0.1.0-x64-setup.exe";
        let assets = [dmg, archive, installer].map(|name| {
            serde_json::json!({
                "name": name,
                "browser_download_url": format!("{prefix}{name}"),
                "sha256": digest,
                "size": 42,
                "mirrors": [{"name": "国内镜像", "url": format!("https://example.com/{name}")}]
            })
        });
        let metadata = serde_json::json!({
            "version": "0.1.0",
            "releaseUrl": RELEASE_PAGE_URL,
            "notes": "First standalone release",
            "publishedAt": "2026-12-04T00:00:00.000Z",
            "assets": assets,
            "mirrors": [{"name": "国内镜像", "baseUrl": "https://example.com", "assets": []}]
        });
        for (kind, filename) in [("macos-app", archive), ("windows-nsis", installer)] {
            let release = serde_json::from_value(metadata.clone()).unwrap();
            let info = release_info(release, "0.0.9".into(), kind).unwrap();
            assert!(info.has_update);
            assert_eq!(info.latest_version, "0.1.0");
            assert_eq!(info.release_url, RELEASE_PAGE_URL);
            assert_eq!(info.notes_summary, "First standalone release");
            assert_eq!(info.asset_name.as_deref(), Some(filename));
            assert_eq!(info.download_url, Some(format!("{prefix}{filename}")));
            assert_eq!(info.asset_sha256.as_deref(), Some(digest.as_str()));
            assert_eq!(info.asset_size, Some(42));
            assert_eq!(info.install_kind, kind);
        }
    }

    #[test]
    fn hash_mismatch_cleans_up_temp_download() {
        let temp = TempDownload::new().unwrap();
        let path = temp.directory.join("pet.exe");
        fs::write(&path, b"abc").unwrap();
        let expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(verify_download(&path, expected).is_ok());
        assert_eq!(
            verify_download(&path, &"0".repeat(64)),
            Err("Update SHA-256 mismatch".into())
        );
        drop(temp);
        assert!(!path.exists());
    }
}
