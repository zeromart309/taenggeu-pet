use serde::{Deserialize, Serialize};
use std::{
    cmp::Ordering,
    fs,
    path::{Path, PathBuf},
    process::{Command, Output},
    sync::{
        atomic::{AtomicBool, Ordering as AtomicOrdering},
        Mutex, OnceLock,
    },
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, Url};

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "macos")]
pub(crate) use macos::configure as configure_macos;
#[cfg(windows)]
mod windows;
#[cfg(windows)]
pub(crate) use windows::{check_runtime, startup_ready};
#[cfg(any(windows, test))]
mod windows_verify;

pub const DEFAULT_RELEASE_API: &str = "https://taenggeu.zeromart.cc.cd/releases/latest.json";
pub const RELEASE_PAGE_URL: &str = "https://taenggeu.zeromart.cc.cd/download";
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
    pub notes_zh: Option<String>,
    pub notes_en: Option<String>,
    pub can_install: bool,
    #[serde(skip)]
    signature: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
pub struct UpdateProgressEvent {
    pub stage: &'static str,
    pub message: String,
    pub info: Option<UpdateInfo>,
}

static UPDATE_BUSY: AtomicBool = AtomicBool::new(false);

struct UpdateFlight;

impl UpdateFlight {
    fn acquire() -> Result<Self, String> {
        UPDATE_BUSY
            .compare_exchange(
                false,
                true,
                AtomicOrdering::Acquire,
                AtomicOrdering::Relaxed,
            )
            .map(|_| Self)
            .map_err(|_| "Another update operation is in progress".into())
    }
}

impl Drop for UpdateFlight {
    fn drop(&mut self) {
        UPDATE_BUSY.store(false, AtomicOrdering::Release);
    }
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
    #[serde(default, rename = "notesZh")]
    notes_zh: Option<String>,
    #[serde(default, rename = "notesEn")]
    notes_en: Option<String>,
    #[serde(default)]
    platforms: Option<std::collections::HashMap<String, SignedAsset>>,
    #[serde(default)]
    assets: Vec<ReleaseAsset>,
    #[serde(flatten)]
    asset: FlatAsset,
}

#[derive(Deserialize)]
struct SignedAsset {
    url: Option<String>,
    signature: Option<String>,
    sha256: Option<String>,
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
        ("windows", "x86_64") => "windows-exe",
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
        "windows-exe" => &[("-windows-x64.exe", "windows-exe")],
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
    let mut windows_signature = None;
    if install_kind == "windows-exe" {
        // Only the platform entry may authorize installation. The asset list
        // remains useful for displaying historical releases.
        if let Some(signed) = release
            .platforms
            .as_ref()
            .and_then(|p| p.get("windows-x86_64"))
        {
            let name = format!("TaenggeuPet-{latest_version}-windows-x64.exe");
            let url = signed.url.as_deref().ok_or("Missing Windows URL")?;
            https_url(url)?;
            let digest = extract_sha256(&signed.sha256).ok_or("Missing Windows SHA-256")?;
            let asset = release.assets.iter().find(|a| a.name == name);
            if asset.is_some_and(|a| {
                a.browser_download_url != url
                    || (a.digest.is_some() && extract_sha256(&a.digest).as_ref() != Some(&digest))
            }) {
                return Err("Inconsistent Windows release".into());
            }
            windows_signature = signed
                .signature
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(str::to_owned);
            release.assets = vec![ReleaseAsset {
                name,
                browser_download_url: url.into(),
                digest: Some(digest),
                size: asset.and_then(|a| a.size),
            }];
        }
    }
    let selected = select_asset(&release.assets, install_kind);
    let asset = selected.map(|(asset, _)| asset);
    let asset_sha256 = asset.and_then(|asset| extract_sha256(&asset.digest));
    if asset.is_some_and(|asset| asset.digest.is_some()) && asset_sha256.is_none() {
        return Err("Release contains an invalid asset SHA-256 digest".into());
    }
    let signature = windows_signature;
    #[cfg(target_os = "macos")]
    let signature = signature.or_else(|| {
        asset
            .filter(|asset| asset.name.to_ascii_lowercase().ends_with(".app.tar.gz"))
            .and_then(|asset| {
                release
                    .platforms
                    .as_ref()?
                    .get(macos::MANIFEST_TARGET)
                    .filter(|signed| {
                        signed.url.as_deref() == Some(asset.browser_download_url.as_str())
                    })?
                    .signature
                    .as_deref()
            })
            .map(str::trim)
            .filter(|signature| !signature.is_empty())
            .map(str::to_owned)
    });
    let has_update = is_newer_version(&latest_version, &current_version);
    #[cfg(windows)]
    let can_install = cfg!(target_arch = "x86_64")
        && has_update
        && install_kind == "windows-exe"
        && asset_sha256.is_some()
        && signature.is_some()
        && windows_verify::key().is_some();
    #[cfg(not(any(windows, target_os = "macos")))]
    let can_install = false;
    #[cfg(target_os = "macos")]
    let can_install = install_kind == "macos-app"
        && has_update
        && asset_sha256.is_some()
        && signature.is_some()
        && macos::public_key().is_some()
        && macos::installed_bundle().is_ok();
    let legacy_notes = clean_notes(release.body);
    let notes_zh = clean_notes(release.notes_zh).or_else(|| legacy_notes.clone());
    let notes_en = clean_notes(release.notes_en).or_else(|| legacy_notes.clone());
    Ok(UpdateInfo {
        has_update,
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
        notes_summary: legacy_notes
            .or_else(|| notes_en.clone())
            .or_else(|| notes_zh.clone())
            .unwrap_or_default()
            .chars()
            .take(500)
            .collect(),
        notes_zh,
        notes_en,
        can_install,
        signature,
    })
}

fn clean_notes(notes: Option<String>) -> Option<String> {
    notes
        .map(|notes| notes.trim().to_owned())
        .filter(|notes| !notes.is_empty())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CheckFailure {
    Busy,
    Timeout,
    Network,
    Tls,
    Http(u16),
    Metadata,
    Endpoint,
    Local,
}

impl CheckFailure {
    fn token(self) -> &'static str {
        match self {
            Self::Busy => "check.busy",
            Self::Timeout => "check.timeout",
            Self::Network => "check.network",
            Self::Tls => "check.tls",
            Self::Http(_) => "check.http",
            Self::Metadata => "check.metadata",
            Self::Endpoint => "check.endpoint",
            Self::Local => "check.local",
        }
    }

    fn report(self, app: &AppHandle) -> String {
        if let Self::Http(status) = self {
            crate::cursor::diagnostics::record_update(app, &format!("check.http status={status}"));
        } else {
            crate::cursor::diagnostics::record_update(app, self.token());
        }
        self.into()
    }
}

impl From<CheckFailure> for String {
    fn from(failure: CheckFailure) -> Self {
        match failure {
            CheckFailure::Http(status) => format!("update.{}.{status}", failure.token()),
            _ => format!("update.{}", failure.token()),
        }
    }
}

fn http_failure(stdout: &[u8]) -> CheckFailure {
    std::str::from_utf8(stdout)
        .ok()
        .and_then(|status| status.trim().parse::<u16>().ok())
        .filter(|status| (300..=599).contains(status))
        .map_or(CheckFailure::Network, CheckFailure::Http)
}

fn run_fetch(mut command: Command) -> Result<Output, CheckFailure> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command.output().map_err(|_| CheckFailure::Local)
}

#[cfg(not(target_os = "windows"))]
fn curl_failure(code: Option<i32>, stdout: &[u8]) -> CheckFailure {
    match code {
        Some(22) => http_failure(stdout),
        Some(28) => CheckFailure::Timeout,
        Some(35 | 51 | 53 | 54 | 58 | 59 | 60 | 66 | 77 | 80 | 82 | 83 | 90 | 91 | 98) => {
            CheckFailure::Tls
        }
        Some(1 | 3 | 47) => CheckFailure::Endpoint,
        Some(63) => CheckFailure::Metadata,
        Some(2 | 23 | 26 | 27) | None => CheckFailure::Local,
        _ => CheckFailure::Network,
    }
}

#[cfg(not(target_os = "windows"))]
fn fetch(url: &Url, path: &Path, metadata: bool) -> Result<(), CheckFailure> {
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
        "--write-out",
        "%{http_code}",
    ]);
    if metadata {
        command.args(["--max-time", "20", "--max-filesize", "2097152"]);
    } else {
        command.args(["--max-time", "600", "--max-filesize", "536870912"]);
    }
    command
        .arg("--output")
        .arg(path)
        .arg("--url")
        .arg(url.as_str());
    let output = run_fetch(command)?;
    if !output.status.success() {
        return Err(curl_failure(output.status.code(), &output.stdout));
    }
    if let failure @ CheckFailure::Http(_) = http_failure(&output.stdout) {
        return Err(failure);
    }
    Ok(())
}

#[cfg(target_os = "windows")]
fn powershell(script: &str) -> Result<Command, String> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    let utf16le: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
    let mut command = Command::new(windows::powershell_path()?);
    command
        .args(["-NoProfile", "-NonInteractive", "-EncodedCommand"])
        .arg(STANDARD.encode(utf16le));
    Ok(command)
}

#[cfg(target_os = "windows")]
fn fetch(url: &Url, path: &Path, metadata: bool) -> Result<(), CheckFailure> {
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
        if ($uri.Scheme -ne 'https' -or $uri.UserInfo) { exit 47 }
        $response = $client.GetAsync($uri, [Net.Http.HttpCompletionOption]::ResponseHeadersRead, $timeout.Token).GetAwaiter().GetResult()
        try {
            $status = [int]$response.StatusCode
            if ($status -in @(301, 302, 303, 307, 308)) {
                if (!$response.Headers.Location -or $hop -eq 5) { exit 47 }
                $uri = [Uri]::new($uri, $response.Headers.Location)
                continue
            }
            if (!$response.IsSuccessStatusCode) {
                [Console]::WriteLine($status)
                exit 22
            }
            $source = $response.Content.ReadAsStreamAsync().GetAwaiter().GetResult()
            $target = [IO.File]::Open($env:TAENG_FETCH_PATH, [IO.FileMode]::CreateNew)
            try {
                $buffer = [byte[]]::new(65536)
                while (($count = $source.ReadAsync($buffer, 0, $buffer.Length, $timeout.Token).GetAwaiter().GetResult()) -gt 0) {
                    if ($target.Length + $count -gt [long]$env:TAENG_FETCH_LIMIT) {
                        exit 63
                    }
                    $target.Write($buffer, 0, $count)
                }
            } finally { $target.Dispose() }
            break
        } finally { $response.Dispose() }
    }
} catch {
    $networkFailure = $false
    if ($timeout.IsCancellationRequested) { exit 28 }
    for ($cause = $_.Exception; $null -ne $cause; $cause = $cause.InnerException) {
        if ($cause -is [OperationCanceledException]) { exit 28 }
        if ($cause -is [Security.Authentication.AuthenticationException]) { exit 35 }
        if ($cause -is [Net.WebException]) {
            if ($cause.Status -in @('TrustFailure', 'SecureChannelFailure')) { exit 35 }
            if ($cause.Status -eq 'Timeout') { exit 28 }
            exit 7
        }
        if ($cause -is [Net.Sockets.SocketException]) { exit 7 }
        if ($cause -is [Net.Http.HttpRequestException]) { $networkFailure = $true }
    }
    if ($networkFailure) { exit 7 }
    exit 23
} finally {
    $timeout.Dispose()
    $client.Dispose()
}
"#,
    )
    .map_err(|_| CheckFailure::Local)?;
    command
        .env("TAENG_FETCH_URL", url.as_str())
        .env("TAENG_FETCH_PATH", path)
        .env("TAENG_FETCH_TIMEOUT", if metadata { "20" } else { "600" })
        .env(
            "TAENG_FETCH_LIMIT",
            if metadata { "2097152" } else { "536870912" },
        );
    let output = run_fetch(command)?;
    if output.status.success() {
        return Ok(());
    }
    Err(match output.status.code() {
        Some(7) => CheckFailure::Network,
        Some(22) => http_failure(&output.stdout),
        Some(28) => CheckFailure::Timeout,
        Some(35) => CheckFailure::Tls,
        Some(47) => CheckFailure::Endpoint,
        Some(63) => CheckFailure::Metadata,
        _ => CheckFailure::Local,
    })
}

#[cfg(any(windows, target_os = "macos", test))]
fn sha256(mut input: impl std::io::Read) -> Result<String, String> {
    use sha2::{Digest, Sha256};

    let mut hasher = Sha256::new();
    let mut buffer = [0_u8; 16 * 1024];
    loop {
        let length = input
            .read(&mut buffer)
            .map_err(|err| format!("Reading update for SHA-256: {err}"))?;
        if length == 0 {
            break;
        }
        hasher.update(&buffer[..length]);
    }
    let actual: String = hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    Ok(actual)
}

#[cfg(any(windows, target_os = "macos", test))]
fn verify_sha256(input: impl std::io::Read, expected: &str) -> Result<(), String> {
    if sha256(input)? != expected {
        return Err("Update SHA-256 mismatch".into());
    }
    Ok(())
}

struct TempDownload {
    directory: PathBuf,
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
        let builder = fs::DirBuilder::new();
        #[cfg(unix)]
        let mut builder = builder;
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder
            .create(&directory)
            .map_err(|err| format!("Creating update directory: {err}"))?;
        Ok(Self { directory })
    }
}

impl Drop for TempDownload {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.directory);
    }
}

fn release_endpoint() -> Result<Url, String> {
    let endpoint = std::env::var("TAENGGEU_UPDATE_URL").unwrap_or_else(|_| {
        option_env!("TAENGGEU_UPDATE_URL")
            .unwrap_or(DEFAULT_RELEASE_API)
            .into()
    });
    https_url(&endpoint)
}

fn check_release(current_version: String, url: &Url) -> Result<UpdateInfo, CheckFailure> {
    let temp = TempDownload::new().map_err(|_| CheckFailure::Local)?;
    let path = temp.directory.join("release.json");
    fetch(url, &path, true)?;
    use std::io::Read;
    const MAX_METADATA: u64 = 2 * 1024 * 1024;
    let mut bytes = Vec::new();
    fs::File::open(&path)
        .and_then(|file| file.take(MAX_METADATA + 1).read_to_end(&mut bytes))
        .map_err(|_| CheckFailure::Local)?;
    if bytes.len() as u64 > MAX_METADATA {
        return Err(CheckFailure::Metadata);
    }
    let release: Release = serde_json::from_slice(&bytes).map_err(|_| CheckFailure::Metadata)?;
    let info = release_info(release, current_version, detect_install_kind())
        .map_err(|_| CheckFailure::Metadata)?;
    #[cfg(target_os = "macos")]
    let info = UpdateInfo {
        can_install: info.can_install && url.as_str() == DEFAULT_RELEASE_API,
        ..info
    };
    *CACHE
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| CheckFailure::Local)? = Some(info.clone());
    Ok(info)
}

fn emit(
    app: &AppHandle,
    stage: &'static str,
    message: impl Into<String>,
    info: Option<UpdateInfo>,
) {
    if matches!(
        stage,
        "downloading" | "verifying" | "installing" | "restarting"
    ) {
        crate::cursor::diagnostics::record_update(app, &format!("install.{stage}"));
    }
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

fn check_and_report(app: &AppHandle) -> Result<UpdateInfo, String> {
    use crate::cursor::diagnostics::record_update;

    record_update(app, "check.started");
    let current = app.package_info().version.to_string();
    let result = release_endpoint()
        .map_err(|_| CheckFailure::Endpoint)
        .and_then(|url| check_release(current, &url));
    match result {
        Ok(info) => {
            record_update(
                app,
                if info.has_update {
                    "check.available"
                } else {
                    "check.up_to_date"
                },
            );
            emit_check_result(app, &info);
            Ok(info)
        }
        Err(failure) => Err(failure.report(app)),
    }
}

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> Result<UpdateInfo, String> {
    let flight = UpdateFlight::acquire().map_err(|_| CheckFailure::Busy.report(&app))?;
    emit(&app, "checking", "Checking for updates", None);
    let worker_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _flight = flight;
        let result = check_and_report(&worker_app);
        if let Err(code) = &result {
            emit(&worker_app, "error", code, None);
        }
        result
    })
    .await
    .map_err(|_| CheckFailure::Local.report(&app))?
}

#[tauri::command]
pub fn get_cached_update_info() -> Option<UpdateInfo> {
    CACHE.get()?.lock().ok()?.clone()
}

fn validate_expected_version(
    info: &UpdateInfo,
    expected_version: &str,
) -> Result<(), &'static str> {
    if !info.has_update || !is_newer_version(&info.latest_version, &info.current_version) {
        return Err("changed");
    }
    if info.latest_version != expected_version {
        return Err("changed");
    }
    if !info.can_install {
        return Err("manual");
    }
    Ok(())
}

fn install_error(app: &AppHandle, reason: &'static str) -> String {
    let code = format!("install.{reason}");
    crate::cursor::diagnostics::record_update(app, &code);
    let code = format!("update.{code}");
    emit(app, "error", &code, get_cached_update_info());
    code
}

#[cfg(any(windows, target_os = "macos"))]
fn download(app: &AppHandle, url: &Url, path: &Path) -> Result<(), &'static str> {
    for attempt in 0..2 {
        match fetch(url, path, false) {
            Ok(()) => return Ok(()),
            Err(error) => {
                error.report(app);
                if attempt == 0 && retryable(error) {
                    // Windows opens the file with CreateNew. Remove only our partial download.
                    if let Err(e) = fs::remove_file(path) {
                        if e.kind() != std::io::ErrorKind::NotFound {
                            return Err("storage");
                        }
                    }
                    std::thread::sleep(Duration::from_secs(1));
                    continue;
                }
                return Err(if error == CheckFailure::Local {
                    "storage"
                } else {
                    "download"
                });
            }
        }
    }
    unreachable!()
}

fn retryable(error: CheckFailure) -> bool {
    matches!(
        error,
        CheckFailure::Timeout | CheckFailure::Network | CheckFailure::Http(502..=504)
    )
}

#[tauri::command]
pub async fn install_available_update(
    app: AppHandle,
    expected_version: String,
) -> Result<(), String> {
    let flight = UpdateFlight::acquire().map_err(|_| CheckFailure::Busy.report(&app))?;
    let worker = app.clone();
    tauri::async_runtime::spawn(async move {
        crate::cursor::diagnostics::record_update(&worker, "install.started");
        install_update(&worker, &expected_version).await?;
        std::mem::forget(flight);
        Ok(())
    })
    .await
    .unwrap_or(Err("internal"))
    .map_err(|reason| install_error(&app, reason))
}

async fn install_update(app: &AppHandle, expected_version: &str) -> Result<(), &'static str> {
    if version_parts(expected_version).is_none() {
        return Err("changed");
    }
    #[cfg(target_os = "macos")]
    let endpoint = https_url(DEFAULT_RELEASE_API).map_err(|_| "manifest")?;
    #[cfg(not(target_os = "macos"))]
    let endpoint = release_endpoint().map_err(|_| "manifest")?;
    let metadata_url = endpoint.clone();
    let current = app.package_info().version.to_string();
    let info = tauri::async_runtime::spawn_blocking(move || {
        match check_release(current.clone(), &metadata_url) {
            Err(failure) if retryable(failure) => {
                std::thread::sleep(Duration::from_secs(1));
                check_release(current, &metadata_url)
            }
            result => result,
        }
    })
    .await
    .map_err(|_| "internal")?
    .map_err(|error| {
        error.report(app);
        "manifest"
    })?;
    validate_expected_version(&info, expected_version)?;

    #[cfg(windows)]
    {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || windows::install(&app, &info))
            .await
            .map_err(|_| "internal")?
    }
    #[cfg(target_os = "macos")]
    {
        macos::install(app, &info, endpoint).await
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    Err("manual")
}

fn next_check_delay(enabled: bool, hours: u32, elapsed: Option<Duration>) -> Option<Duration> {
    if !enabled {
        return None;
    }
    match elapsed {
        None => Some(Duration::from_secs(5)),
        Some(_) if hours == 0 => None,
        Some(age) => Some(Duration::from_secs(u64::from(hours) * 3600).saturating_sub(age)),
    }
}

pub struct UpdateTimer(pub std::thread::Thread);

pub fn start_background_update_check(app: AppHandle) {
    let _ = std::thread::Builder::new()
        .name("taeng-update-check".into())
        .spawn(move || {
            app.manage(UpdateTimer(std::thread::current()));
            let mut last_check: Option<std::time::Instant> = None;
            let started = std::time::Instant::now();
            loop {
                let delay = {
                    let state = app.state::<crate::AppState>();
                    let Ok(settings) = state.settings.lock() else { return };
                    next_check_delay(
                        settings.auto_update_check,
                        settings.update_check_hours,
                        last_check.map(|time| time.elapsed()),
                    )
                };
                let Some(mut delay) = delay else {
                    std::thread::park();
                    continue;
                };
                if last_check.is_none() {
                    delay = delay.saturating_sub(started.elapsed());
                }
                if !delay.is_zero() {
                    std::thread::park_timeout(delay);
                    continue;
                }
                if let Ok(_flight) = UpdateFlight::acquire() {
                    let _ = check_and_report(&app);
                }
                last_check = Some(std::time::Instant::now());
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_check_schedule_respects_preferences() {
        let age = Some(Duration::from_secs(3600));
        assert_eq!(next_check_delay(false, 6, None), None);
        assert_eq!(next_check_delay(false, 1, age), None);
        assert_eq!(next_check_delay(true, 0, None), Some(Duration::from_secs(5)));
        assert_eq!(next_check_delay(true, 0, age), None);
        assert_eq!(next_check_delay(true, 1, age), Some(Duration::ZERO));
        assert_eq!(next_check_delay(true, 6, age), Some(Duration::from_secs(18000)));
        assert_eq!(next_check_delay(true, 24, age), Some(Duration::from_secs(82800)));
    }

    #[cfg(not(target_os = "windows"))]
    #[test]
    fn curl_check_failures_use_safe_codes() {
        for (code, output, expected) in [
            (6, "000", CheckFailure::Network),
            (28, "000", CheckFailure::Timeout),
            (28, "200", CheckFailure::Timeout),
            (60, "000", CheckFailure::Tls),
            (22, "503", CheckFailure::Http(503)),
            (63, "200", CheckFailure::Metadata),
            (47, "302", CheckFailure::Endpoint),
            (23, "200", CheckFailure::Local),
        ] {
            assert_eq!(curl_failure(Some(code), output.as_bytes()), expected);
        }
    }

    #[test]
    fn http_detail_only_contains_a_valid_status_code() {
        assert_eq!(
            String::from(http_failure(b"404\r\n")),
            "update.check.http.404"
        );
        assert_eq!(
            http_failure(b"404 https://example.com"),
            CheckFailure::Network
        );
        assert_eq!(http_failure(b"200"), CheckFailure::Network);
        assert_eq!(http_failure(b"999"), CheckFailure::Network);
    }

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
            ("windows-exe", &assets[..], 3, "windows-exe"),
        ] {
            let (selected, actual_kind) = select_asset(subset, kind).unwrap();
            assert_eq!(selected.name, assets[index].name);
            assert_eq!(actual_kind, selected_kind);
        }
        assert!(select_asset(&assets[4..], "windows-exe").is_none());
        assert!(select_asset(&assets, "manual").is_none());
        assert!(select_asset(&assets[3..], "macos-app").is_none());
    }

    #[test]
    fn retries_only_transient_download_failures() {
        assert!(retryable(CheckFailure::Http(503)));
        assert!(retryable(CheckFailure::Timeout));
        for failure in [
            CheckFailure::Tls,
            CheckFailure::Http(404),
            CheckFailure::Metadata,
            CheckFailure::Local,
        ] {
            assert!(!retryable(failure));
        }
    }

    #[test]
    fn binds_install_to_the_reviewed_newer_version() {
        let release = serde_json::from_value(serde_json::json!({ "version": "v0.2.0" })).unwrap();
        let mut info = release_info(release, "0.1.0".into(), "windows-exe").unwrap();
        assert!(!info.can_install);
        assert_eq!(validate_expected_version(&info, "0.2.0"), Err("manual"));
        info.can_install = true;
        assert!(validate_expected_version(&info, "0.2.0").is_ok());
        assert!(validate_expected_version(&info, "0.2.0+other").is_err());
        assert_eq!(validate_expected_version(&info, "0.3.0"), Err("changed"));
        info.current_version = "0.2.0".into();
        assert!(validate_expected_version(&info, "0.2.0").is_err());
    }

    #[test]
    fn windows_requires_consistent_signed_platform() {
        let url = "https://example.org/app.exe";
        let metadata = serde_json::json!({
            "version":"0.7.0",
            "platforms":{"windows-x86_64":{"url":url,"sha256":"ab".repeat(32),"signature":"test-signature"}}
        });
        let parse = |data| {
            release_info(
                serde_json::from_value(data).unwrap(),
                "0.6.0".into(),
                "windows-exe",
            )
        };
        let info = parse(metadata.clone()).unwrap();
        assert_eq!(
            info.asset_name.as_deref(),
            Some("TaenggeuPet-0.7.0-windows-x64.exe")
        );
        assert_eq!(info.signature.as_deref(), Some("test-signature"));
        assert!(!serde_json::to_string(&info)
            .unwrap()
            .contains("test-signature"));
        for (field, invalid) in [("url", "http://example.org"), ("sha256", "123")] {
            let mut bad = metadata.clone();
            bad["platforms"]["windows-x86_64"][field] = invalid.into();
            assert!(parse(bad).is_err());
        }
        let mut bad = metadata.clone();
        bad["assets"] = serde_json::json!([{"name":"TaenggeuPet-0.7.0-windows-x64.exe","url":url,"sha256":"cd".repeat(32)}]);
        assert!(parse(bad).is_err());
        let mut unsigned = metadata.clone();
        unsigned["platforms"]["windows-x86_64"]["signature"] = serde_json::Value::Null;
        assert!(!parse(unsigned).unwrap().can_install);
        let mut downgrade = metadata;
        downgrade["version"] = "0.5.0".into();
        let info = parse(downgrade).unwrap();
        assert!(!info.can_install);
        assert_eq!(validate_expected_version(&info, "0.5.0"), Err("changed"));
    }

    #[test]
    fn localizes_notes_and_falls_back_to_legacy_notes() {
        let release = serde_json::from_value(serde_json::json!({
            "version": "0.2.0",
            "notes": " Legacy ",
            "notesZh": " 新版本 ",
            "notesEn": null
        }))
        .unwrap();
        let info = release_info(release, "0.1.0".into(), "manual").unwrap();
        assert_eq!(info.notes_summary, "Legacy");
        assert_eq!(info.notes_zh.as_deref(), Some("新版本"));
        assert_eq!(info.notes_en.as_deref(), Some("Legacy"));

        let release = serde_json::from_value(serde_json::json!({ "version": "0.2.0" })).unwrap();
        let info = release_info(release, "0.1.0".into(), "manual").unwrap();
        let json = serde_json::to_value(info).unwrap();
        assert!(json.get("notesZh").unwrap().is_null());
        assert!(json.get("notesEn").unwrap().is_null());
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
                "name": "pet-windows-x64.exe", "browser_download_url": "https://example.com/setup.exe",
                "digest": format!("sha256:{digest}"), "size": 42
            }]
        });
        let flat = serde_json::json!({
            "version": "1.0.0", "releaseUrl": "https://example.com/release", "notes": "notes",
            "assetName": "pet-windows-x64.exe", "url": "https://example.com/setup.exe",
            "sha256": digest, "size": 42
        });
        for metadata in [github, flat] {
            let release = serde_json::from_value(metadata).unwrap();
            let info = release_info(release, "0.9.0".into(), "windows-exe").unwrap();
            assert!(info.has_update);
            assert_eq!(info.latest_version, "1.0.0");
            assert_eq!(info.release_url, "https://example.com/release");
            assert_eq!(info.notes_summary, "notes");
            assert_eq!(info.asset_size, Some(42));
            assert_eq!(info.asset_sha256.as_deref(), Some(digest.as_str()));
            assert_eq!(info.install_kind, "windows-exe");
        }
    }

    #[test]
    fn reads_pages_release_with_r2_assets_and_mirrors() {
        let digest = "ab".repeat(32);
        let prefix = "https://taenggeu-pet.pages.dev/api/download?file=";
        let dmg = "TaenggeuPet-0.1.0-macos-universal.dmg";
        let archive = "TaenggeuPet-0.1.0-macos-universal.app.tar.gz";
        let installer = "TaenggeuPet-0.1.0-windows-x64.exe";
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
        for (kind, filename) in [("macos-app", archive), ("windows-exe", installer)] {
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

    #[cfg(target_os = "macos")]
    #[test]
    fn binds_signature_to_target_and_exact_asset_and_keeps_it_out_of_ipc() {
        let url = "https://example.com/mac.tar.gz";
        for (target, signed_url, matches) in [
            (macos::MANIFEST_TARGET, url, true),
            ("windows-x86_64", url, false),
            (macos::MANIFEST_TARGET, "https://example.com/other", false),
        ] {
            let release = serde_json::from_value(serde_json::json!({
                "version": "0.5.0",
                "platforms": { (target): { "url": signed_url, "signature": "test-signature" } },
                "assets": [{"name": "pet-macos-universal.app.tar.gz", "url":url, "sha256":"ab".repeat(32)}]
            })).unwrap();
            let info = release_info(release, "0.4.1".into(), "macos-app").unwrap();
            assert_eq!(info.signature.is_some(), matches);
            assert!(!serde_json::to_string(&info)
                .unwrap()
                .contains("test-signature"));
        }
    }

    #[test]
    fn hash_mismatch_cleans_up_temp_download() {
        let temp = TempDownload::new().unwrap();
        let path = temp.directory.join("pet.exe");
        fs::write(&path, b"abc").unwrap();
        let expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert!(verify_sha256(fs::File::open(&path).unwrap(), expected).is_ok());
        assert_eq!(
            verify_sha256(fs::File::open(&path).unwrap(), &"0".repeat(64)),
            Err("Update SHA-256 mismatch".into())
        );
        drop(temp);
        assert!(!path.exists());
    }
}
