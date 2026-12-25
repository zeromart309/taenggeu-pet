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
$old = Join-Path $root 'official080.exe'
Invoke-WebRequest 'https://github.com/zeromart309/taenggeu-pet-releases/releases/download/v0.8.0/TaenggeuPet-0.8.0-windows-x64.exe' -OutFile $old
if ((Get-FileHash $old).Hash -ne '293632131b439f042d7c054f600098b95534914bced6608544867b39e4fd7f1a') { throw 'Unexpected old package' }
$target = Join-Path $folder $exe[0].Name
Copy-Item $old $target -Force
# A live process alone is not evidence that Tauri setup has persisted a profile.
$syncFile = Join-Path $profileDir 'sync.json'
function Wait-PetReady($process, $phase) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $webview = $false
    while ($clock.Elapsed.TotalSeconds -lt 90) {
        if ($process.WaitForExit(1000)) { throw "$phase exited ($($process.ExitCode))" }
        if (!$webview) {
            $webview = [bool](Get-CimInstance Win32_Process -Filter "ParentProcessId=$($process.Id) AND Name='msedgewebview2.exe'")
        }
        if ($webview -and (Test-Path -LiteralPath $syncFile)) {
            $record = Get-Content -LiteralPath $syncFile -Raw | ConvertFrom-Json -AsHashtable
            if ($record.deviceId -and !$record.ContainsKey('fixturePending')) {
                Write-Host "$phase WebView2 and sync write ready at $($clock.Elapsed.TotalSeconds)s"
                return
            }
        }
    }
    $observed = @(Get-ChildItem -Path $env:APPDATA,$env:LOCALAPPDATA -Filter sync.json -File -Recurse -ErrorAction SilentlyContinue)
    Write-Host "$phase WebView2=$webview, matching profile files=$($observed.Count)"
    foreach ($entry in $observed) { Write-Host "profile parent: $($entry.Directory.Name)" }
    throw "$phase failed to reach WebView2 and sync readiness"
}
# The old executable must rewrite the synthetic legacy fixture before it is accepted.
@{deviceId='upgrade_device_080';fixturePending=$true;automatic=$false;choices=@{fixture='later'};pins=@('first-day')} |
    ConvertTo-Json | Set-Content -LiteralPath $syncFile -Encoding utf8NoBOM
$previous = Start-Process -FilePath $target -WorkingDirectory $folder -PassThru
try {
    Wait-PetReady $previous 'Official v0.8.0'
} finally {
    if (!$previous.HasExited) { $previous.Kill($true) }
    if (!$previous.WaitForExit(10000)) { throw 'Old exit timeout' }
}
$state = Get-Content $syncFile -Raw | ConvertFrom-Json -AsHashtable
if ($state.deviceId -ne 'upgrade_device_080' -or $state.choices.fixture -ne 'later') { throw 'Old app failed to retain fixture' }
$state.fixturePending = $true
$state | ConvertTo-Json -Depth 60 | Set-Content $syncFile
$settingsFile = Join-Path $profileDir 'settings.json'
@{theme='dark';albumMotion=$true;cursorKeepTextBeam=$true} | ConvertTo-Json | Set-Content $settingsFile
# Use the actual credential provider with a synthetic session in this throwaway user.
Add-Content 'src-tauri/src/sync.rs' @'
#[test]
fn fixture_vault_upgrade() {
    let file=std::env::var_os("RC_FIXTURE_FILE").expect("fixture");
    let state:SyncStateFile=serde_json::from_slice(&fs::read(file).unwrap()).unwrap();
    let id=vault_id(&state);
    if std::env::var("RC_PHASE").unwrap()=="seed" {
        assert!(SystemVault.load(&id).unwrap().is_none());
        let s=PassportSession{user_id:"fixture".into(),nickname:"Test".into(),..Default::default()};
        SystemVault.store(&id,Some(&serde_json::to_string(&s).unwrap())).unwrap();
    } else {
        let s:PassportSession=serde_json::from_str(&SystemVault.load(&id).unwrap().unwrap()).unwrap();
        assert_eq!(s.user_id,"fixture");
        SystemVault.store(&id,None).unwrap();
    }
}
'@
$env:RC_FIXTURE_FILE=$syncFile
$env:RC_PHASE='seed'
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml fixture_vault_upgrade
Write-Host 'Official v0.8.0 launched, synthetic settings staged'
Copy-Item $env:TAENGGEU_SMOKE_EXE $target -Force
$app = Start-Process -FilePath (Join-Path $folder $exe[0].Name) -WorkingDirectory $folder -PassThru
try {
    Wait-PetReady $app 'Candidate'
    if ($app.WaitForExit(3000)) { throw "GUI exited early ($($app.ExitCode))" }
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
$env:RC_PHASE='check'
cargo test --lib --locked --manifest-path src-tauri/Cargo.toml fixture_vault_upgrade
$new = Get-Content $syncFile -Raw | ConvertFrom-Json -AsHashtable
$settings = Get-Content $settingsFile -Raw | ConvertFrom-Json -AsHashtable
if ($new.deviceId -ne $state.deviceId -or $new.apiBase -ne $state.apiBase -or $new.automatic -or $new.choices.fixture -ne 'later' -or $new.pins[0] -ne 'first-day') { throw 'Sync state lost' }
if ($settings.theme -ne 'dark' -or $settings.ContainsKey('albumMotion') -or $settings.ContainsKey('cursorKeepTextBeam')) { throw 'Migration failed' }
Write-Host 'Upgrade retained sync state, pins and theme, cleaned old flags'
# Only modify the disposable test harness after release compilation.
$testPath = 'src-tauri/src/updater/windows.rs'
$code = Get-Content $testPath -Raw
$from = $code.IndexOf('let old = fs::read(', $code.IndexOf('fn windows_single_exe_smoke'))
$end = $code.IndexOf('for scenario in', $from)
$env:TAENG_OLD_FIXTURE = $old
$code = $code.Substring(0,$from) + 'let old = fs::read(std::env::var_os("TAENG_OLD_FIXTURE").unwrap()).unwrap(); ' + $code.Substring($end)
$launcher = 'src-tauri/src/updater/windows_launcher.ps1'
$patched = (Get-Content $launcher -Raw).Replace('$null = Start-Verified $env:TAENG_PREVIOUS $false', '$restored = Start-Verified $env:TAENG_PREVIOUS $false; Start-Sleep -Seconds 4; $restored.Kill(); $restored.WaitForExit()')
if ($patched -notmatch 'restored.Kill') { throw 'Rollback hook not installed' }
Set-Content $launcher $patched
Set-Content $testPath $code
$output = cargo test --locked --manifest-path src-tauri/Cargo.toml windows_single_exe_smoke -- --nocapture 2>&1 |
    Tee-Object -FilePath smoke.log
$output | Write-Output
if ($LASTEXITCODE -ne 0 -or !($output -match 'TAENGGEU_WINDOWS_SINGLE_EXE_SMOKE_OK')) {
    throw 'Native single EXE smoke failed or did not run'
}
if ([IO.File]::ReadAllText($marker) -ne 'preserve') { throw 'Roaming app data changed' }
if ((Get-Item $runKey).GetValue('TaenggeuPet') -ne $null) { throw 'Autostart unexpectedly enabled' }
