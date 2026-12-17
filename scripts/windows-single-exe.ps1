param([Parameter(Mandatory)][ValidateSet('Build','Smoke')][string]$Phase)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
if ($identity.Name -notmatch '\\tg[0-9a-f]{12}$' -or $identity.Groups.Value -contains 'S-1-5-32-544') {
    throw 'Expected a disposable non-administrator account'
}
whoami
$env:USERPROFILE = [Environment]::GetFolderPath('UserProfile')
$env:APPDATA = [Environment]::GetFolderPath('ApplicationData')
$env:LOCALAPPDATA = [Environment]::GetFolderPath('LocalApplicationData')
if ((Split-Path $env:USERPROFILE -Leaf) -ne ($identity.Name -split '\\')[-1]) {
    throw 'Expected an isolated user profile'
}
$root = (Get-Location).Path
$env:PATH = "$root;$root\tools\node_modules\.bin;$root\rust\bin;$env:PATH"
$env:TAENGGEU_UPDATER_PUBLIC_KEY = (Get-Content public.txt -Raw).Trim()
$env:CARGO_HOME = "$root\cargo-home"
$env:CARGO_PROFILE_TEST_DEBUG = '0'
$env:TEMP = $env:TMP = (New-Item -Force -ItemType Directory "$root\temp").FullName
if ($Phase -eq 'Build') {
    pnpm.cmd install --frozen-lockfile
    cargo test --locked --manifest-path src-tauri/Cargo.toml
    pnpm.cmd tauri build --no-bundle -- --locked
    exit 0
}

$exe = @(Get-ChildItem signed\*-windows-x64.exe -File)
if ($exe.Count -ne 1) { throw 'Expected a single signed EXE' }
$env:TAENGGEU_SMOKE_EXE = $exe[0].FullName
# Start an isolated copy without the checksum, signature or any other companion files.
$folder = (New-Item -ItemType Directory 'Standalone Test').FullName
Copy-Item $env:TAENGGEU_SMOKE_EXE $folder
$env:WEBVIEW2_USER_DATA_FOLDER = "$root\standalone-webview"
# Only this disposable account's Run key and roaming profile are touched.
$runKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
if (!(Test-Path $runKey)) { New-Item -Path $runKey -Force | Out-Null }
New-ItemProperty -Path $runKey -Name TaenggeuPet -Value '"C:\Previous Folder\pet.exe"' -PropertyType String | Out-Null
$profileDir = Join-Path $env:APPDATA 'com.taenggeu.pet'
New-Item -Path $profileDir -ItemType Directory -Force | Out-Null
$marker = Join-Path $profileDir 'retention-test.txt'
[IO.File]::WriteAllText($marker, 'preserve')
$app = Start-Process -FilePath (Join-Path $folder $exe[0].Name) -WorkingDirectory $folder -PassThru
try {
    if ($app.WaitForExit(10000)) { throw "GUI exited early ($($app.ExitCode))" }
    if (!(Get-CimInstance Win32_Process -Filter "ParentProcessId=$($app.Id) AND Name='msedgewebview2.exe'")) {
        throw 'No WebView2 child for the running application'
    }
    $expected = '"' + (Join-Path $folder $exe[0].Name) + '"'
    if ((Get-ItemPropertyValue $runKey TaenggeuPet) -ne $expected) { throw 'Startup path was not repaired' }
    Remove-ItemProperty $runKey TaenggeuPet
    $duplicate = Start-Process -FilePath (Join-Path $folder $exe[0].Name) -WorkingDirectory $folder -PassThru
    if (!$duplicate.WaitForExit(10000) -or $duplicate.ExitCode -ne 0 -or $app.HasExited) {
        throw 'Concurrent launch failed to preserve the original instance'
    }
    Write-Host 'Standalone GUI, WebView2, moved startup path and duplicate launch passed'
} finally {
    Remove-Item Env:WEBVIEW2_USER_DATA_FOLDER
    if (!$app.HasExited) { $app.Kill($true) }
    if (!$app.WaitForExit(15000)) { throw 'GUI did not exit' }
}
$output = cargo test --locked --manifest-path src-tauri/Cargo.toml windows_single_exe_smoke -- --nocapture 2>&1 |
    Tee-Object -FilePath smoke.log
$output | Write-Output
if ($LASTEXITCODE -ne 0 -or !($output -match 'TAENGGEU_WINDOWS_SINGLE_EXE_SMOKE_OK')) {
    throw 'Native single EXE smoke failed or did not run'
}
if ([IO.File]::ReadAllText($marker) -ne 'preserve') { throw 'Roaming app data changed' }
if ((Get-Item $runKey).GetValue('TaenggeuPet') -ne $null) { throw 'Autostart unexpectedly enabled' }
