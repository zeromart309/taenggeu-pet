#Requires -Version 7.0

[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string] $InstallerPath,

    [Parameter(Mandatory)]
    [string] $LegacyInstallerPath,

    [Parameter(Mandatory)]
    [string] $Version,

    [ValidateSet('0.1.0','0.4.1','0.5.0','0.6.0')]
    [string] $UpgradeFrom = '0.1.0',

    # Run recent user upgrades without machine fixtures or UAC on a standard account.
    [switch] $UserOnly,

    # Requires an operator on the runner desktop to advance the installer UI.
    [switch] $InteractiveUpgrade
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (-not $IsWindows -or -not [Environment]::Is64BitProcess) {
    throw 'Run this smoke test in 64-bit PowerShell on a clean, disposable Windows runner.'
}

$installer = (Resolve-Path -LiteralPath $InstallerPath).ProviderPath
$legacyInstaller = (Resolve-Path -LiteralPath $LegacyInstallerPath).ProviderPath
$legacyHash = @{
    '0.4.1' = '1486c78aecdaee0dbc6a256acef08b2f79a2dc4b5bbe50817e2da407d65c5106'
    '0.5.0' = '8a60478fa54be2733100349d36a48b27466bf26cee6ce1d802c40441d22b06fd'
    '0.6.0' = '30d4da7416c2cb1dd5b87943ce94d33dfe607945f5a4610e6625b462feb3e2f7'
    '0.1.0' = 'd87f247c9b520af9cb5fe16330b2ec0a303232c7412c6371acf85ef6a7dc5155'
}[$UpgradeFrom]
$actualLegacyHash = (Get-FileHash -LiteralPath $legacyInstaller -Algorithm SHA256).Hash
if ($actualLegacyHash -ne $legacyHash) {
    throw "Expected the published v$UpgradeFrom installer at '$legacyInstaller' with SHA-256 $legacyHash, got $actualLegacyHash."
}

$uninstallSubkey = 'Microsoft\Windows\CurrentVersion\Uninstall\TaenggeuPet'
$userRecord = "HKCU:\Software\$uninstallSubkey"
$machineRecords = @(
    "HKLM:\Software\$uninstallSubkey"
    "HKLM:\Software\WOW6432Node\$uninstallSubkey"
)
$defaultDirectory = Join-Path $env:LOCALAPPDATA 'TaenggeuPet'
# A distinct legacy path proves the upgrade actually reuses the registered location.
$legacyDirectory = Join-Path $env:LOCALAPPDATA 'TaenggeuPet Smoke Legacy'
$machineDirectory = Join-Path $env:ProgramFiles 'TaenggeuPet'
$machineParent = Join-Path $env:ProgramFiles 'TaenggeuPet Smoke Protected'
$customMachineDirectory = Join-Path $machineParent 'TaenggeuPet Custom'
$directories = @($defaultDirectory, $legacyDirectory, $machineDirectory, $customMachineDirectory)
$machineArguments = '/S /TAENGELEVATED=1033'
$principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
$elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($UserOnly -and ($UpgradeFrom -eq '0.1.0' -or $elevated)) {
    throw 'UserOnly requires a recent fixture and a non-elevated process.'
}
if (-not $elevated -and -not $InteractiveUpgrade -and -not $UserOnly) {
    throw 'The machine installation smoke test requires an elevated Windows runner.'
}
$desktop = [Environment]::GetFolderPath('DesktopDirectory', 'DoNotVerify')
$programs = [Environment]::GetFolderPath('Programs', 'DoNotVerify')
$shortcuts = @(
    (Join-Path $desktop 'TaenggeuPet.lnk')
    (Join-Path $programs 'TaenggeuPet.lnk')
    (Join-Path $programs 'TaenggeuPet\TaenggeuPet.lnk')
    (Join-Path ([Environment]::GetFolderPath('CommonDesktopDirectory')) 'TaenggeuPet.lnk')
    (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'TaenggeuPet.lnk')
    (Join-Path ([Environment]::GetFolderPath('CommonPrograms')) 'TaenggeuPet\TaenggeuPet.lnk')
)
$cleanPaths = @($userRecord) + $machineRecords + $directories + $shortcuts

function Invoke-Nsis {
    param([string] $Path, [string] $Arguments = '/S', [int] $ExpectedExitCode = 0)

    Write-Host "Running '$Path' $Arguments"
    # NSIS expects an unquoted /D path as the final argument, including spaces.
    $start = @{ FilePath = $Path; PassThru = $true }
    if ($Arguments) {
        $start.ArgumentList = $Arguments
    }
    $process = Start-Process @start
    try {
        if (-not $process.WaitForExit(300000)) {
            try {
                $process.Kill($true)
            } catch {
                Write-Warning "Could not terminate PID $($process.Id) and its children. $_"
            }
            throw "'$Path' timed out after 300 seconds (PID $($process.Id))."
        }
        if ($process.ExitCode -ne $ExpectedExitCode) {
            throw "'$Path' exited with code $($process.ExitCode), expected $ExpectedExitCode."
        }
    } finally {
        $process.Dispose()
    }
}

function Assert-Equal {
    param([string] $Description, [string] $Expected, [string] $Actual)

    if ($Actual -ne $Expected) {
        throw "$Description expected '$Expected', got '$Actual'."
    }
}

function Assert-Installed {
    param([string] $Directory, [string] $Version, [string] $ScopeMarker, [switch] $AllUsers)

    $binary = Get-Item -LiteralPath (Join-Path $Directory 'TaenggeuPet.exe')
    $uninstaller = Get-Item -LiteralPath (Join-Path $Directory 'uninstall.exe')
    $versionInfo = $binary.VersionInfo
    $fileVersion = "$($versionInfo.FileMajorPart).$($versionInfo.FileMinorPart).$($versionInfo.FileBuildPart)"
    Assert-Equal 'Executable file version' $Version $fileVersion

    $recordPath = if ($AllUsers) { $machineRecords[0] } else { $userRecord }
    $registryRoot = if ($AllUsers) { 'HKLM:' } else { 'HKCU:' }
    $currentUser = if ($AllUsers) { '' } else { $ScopeMarker }
    $allUsersMarker = if ($AllUsers) { '1' } else { '' }
    $record = Get-Item -LiteralPath $recordPath
    Assert-Equal 'DisplayName' 'TaenggeuPet' ($record.GetValue('DisplayName'))
    Assert-Equal 'DisplayVersion' $Version ($record.GetValue('DisplayVersion'))
    Assert-Equal 'InstallLocation' ('"{0}"' -f $Directory) ($record.GetValue('InstallLocation'))
    Assert-Equal 'MainBinaryName' $binary.Name ($record.GetValue('MainBinaryName'))
    Assert-Equal 'UninstallString' ('"{0}"' -f $uninstaller.FullName) ($record.GetValue('UninstallString'))
    Assert-Equal 'CurrentUser marker' $currentUser ($record.GetValue('CurrentUser'))
    Assert-Equal 'AllUsers marker' $allUsersMarker ($record.GetValue('AllUsers'))

    $publisher = $record.GetValue('Publisher')
    if ([string]::IsNullOrWhiteSpace($publisher)) {
        throw "Publisher is missing from '$recordPath'."
    }
    $locationRecord = Get-Item -LiteralPath "$registryRoot\Software\$publisher\TaenggeuPet"
    Assert-Equal 'Registered install directory' $Directory ($locationRecord.GetValue(''))

    foreach ($path in (@($userRecord) + $machineRecords + $directories)) {
        if ($path -ne $Directory -and $path -ne $recordPath -and (Test-Path -LiteralPath $path)) {
            throw "Unexpected parallel or machine installation at '$path'."
        }
    }
    Write-Host "Verified TaenggeuPet $Version at '$Directory' and its $registryRoot registration."
}

function Stop-SmokeApp([Diagnostics.Process] $Process, [string] $Image) {
    Assert-Equal 'Running image' $Image $Process.Path
    $quit = [Threading.EventWaitHandle]::OpenExisting("Local\TaenggeuPet.Quit.$($Process.Id)")
    try {
        $null = $quit.Set()
        if (-not $Process.WaitForExit(30000) -or $Process.ExitCode -ne 0) {
            throw 'Tray app did not shut down normally.'
        }
    } finally { $quit.Dispose() }
}

# Exercise the actual helper and installer on an interactive disposable runner.
# The harness substitutes for Rust only at the nonce and shutdown boundary.
function Test-CooperativeRestart([string] $Directory) {
    $image = Join-Path $Directory 'TaenggeuPet.exe'
    $app = Start-Process -FilePath $image -WorkingDirectory $Directory -PassThru
    $nonce = [guid]::NewGuid().ToString('N')
    $ready = [Threading.EventWaitHandle]::new($false, 'ManualReset', "Local\TaenggeuPet.UpdateReady.$nonce")
    $scratch = (New-Item -ItemType Directory -Path (Join-Path $env:TEMP "taeng-smoke-$nonce")).FullName
    $copy = Join-Path $scratch 'setup.exe'
    $marker = Join-Path $scratch 'app-shutdown'
    Copy-Item -LiteralPath $installer -Destination $copy
    try {
        if (-not $app.WaitForInputIdle(30000)) { throw 'App startup timed out.' }
        $script = Get-Content -Raw -LiteralPath "$PSScriptRoot/../src-tauri/src/updater/windows_launcher.ps1"
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($script))
        $start = [Diagnostics.ProcessStartInfo]::new("$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe")
        $start.UseShellExecute = $false
        $start.Arguments = "-NoProfile -NonInteractive -EncodedCommand $encoded"
        $start.Environment['TAENG_UPDATER_EXE'] = $image
        $start.Environment['TAENG_UPDATER_INSTALLER'] = $copy
        $start.Environment['TAENG_UPDATER_DIR'] = $scratch
        $start.Environment['TAENG_UPDATER_HANDOFF'] = $marker
        $start.Environment['TAENG_UPDATER_PID'] = [string]$app.Id
        $start.Environment['TAENG_UPDATER_NONCE'] = $nonce
        $helper = [Diagnostics.Process]::Start($start)
        if (-not $ready.WaitOne(60000) -or $app.HasExited) { throw 'Setup did not request shutdown.' }
        New-Item -ItemType File -Path $marker | Out-Null
        Stop-SmokeApp $app $image
        if (-not $helper.WaitForExit(90000) -or $helper.ExitCode -ne 0) { throw 'Update helper failed.' }
        $running = @(Get-Process -Name TaenggeuPet | Where-Object { $_.Path -eq $image })
        Assert-Equal 'Restart count' '1' $running.Count
        if (-not $running[0].WaitForInputIdle(30000)) { throw 'Restart timed out.' }
        Stop-SmokeApp $running[0] $image
        if (Test-Path -LiteralPath $scratch) { throw 'Helper did not clean up.' }
    } finally {
        $ready.Dispose()
        $app.Dispose()
    }
}

function Invoke-Uninstall {
    param([string] $Directory)

    Invoke-Nsis -Path (Join-Path $Directory 'uninstall.exe')
    # NSIS can exit its launcher before the temporary uninstaller finishes.
    # Silent uninstall intentionally retains the saved install location and app data.
    $timer = [Diagnostics.Stopwatch]::StartNew()
    do {
        $remaining = @($cleanPaths | Where-Object { Test-Path -LiteralPath $_ })
        if ($remaining.Count -eq 0) {
            Write-Host 'Verified uninstall removed the install directory, uninstall registration and shortcuts.'
            return
        }
        Start-Sleep -Milliseconds 250
    } while ($timer.Elapsed.TotalSeconds -lt 60)
    throw "Uninstall cleanup timed out after 60 seconds. Remaining paths: $($remaining -join ', ')"
}

# Each invocation exercises one published source on a disposable runner.
# Repeat with -InteractiveUpgrade in a standard desktop session (UAC required).
function Test-RecentUpgrade([string] $Directory, [bool] $Machine) {
    $scope = if ($Machine) { 'All users' } else { 'Only me' }
    Write-Host "Testing $UpgradeFrom to $Version ($scope, $Directory)"
    if ($InteractiveUpgrade) {
        Write-Host "Choose $scope and set the final path to '$Directory'. Clear Run on Finish."
        Invoke-Nsis $legacyInstaller ''
    } elseif ($Machine) {
        Invoke-Nsis $legacyInstaller "$machineArguments /D=$Directory"
    } else {
        Invoke-Nsis $legacyInstaller
        if ($Directory -ne $defaultDirectory) {
            # Recent current-user setup deliberately ignores /D. Relocate the
            # disposable fixture only. Interactive runs use the actual picker.
            Assert-Installed $defaultDirectory $UpgradeFrom '1'
            Move-Item -LiteralPath $defaultDirectory -Destination $Directory
            $record = Get-Item -LiteralPath $userRecord
            $publisherKey = "HKCU:\Software\$($record.GetValue('Publisher'))\TaenggeuPet"
            Set-Item -LiteralPath $publisherKey -Value $Directory
            Set-ItemProperty $userRecord InstallLocation ('"{0}"' -f $Directory)
            Set-ItemProperty $userRecord UninstallString ('"{0}\uninstall.exe"' -f $Directory)
            Set-ItemProperty $userRecord DisplayIcon ('"{0}\TaenggeuPet.exe"' -f $Directory)
        }
    }
    $expected = @{ Directory = $Directory; ScopeMarker = '1'; AllUsers = $Machine }
    Assert-Installed @expected -Version $UpgradeFrom
    $image = Join-Path $Directory 'TaenggeuPet.exe'
    $remove = Join-Path $Directory 'uninstall.exe'
    $before = (Get-FileHash -LiteralPath $image).Hash
    $beforeRemove = (Get-FileHash -LiteralPath $remove).Hash
    $dataRoot = Join-Path $env:APPDATA 'com.taenggeu.pet'
    [IO.Directory]::CreateDirectory($dataRoot) | Out-Null
    $data = Join-Path $dataRoot ("test-{0}.txt" -f [guid]::NewGuid())
    Set-Content -LiteralPath $data -Value 'keep' -NoNewline

    function Assert-Unchanged {
        Assert-Installed @expected -Version $UpgradeFrom
        Assert-Equal 'Original app' $before (Get-FileHash -LiteralPath $image).Hash
        Assert-Equal 'Original uninstaller' $beforeRemove (Get-FileHash -LiteralPath $remove).Hash
        Assert-Equal 'User data' 'keep' (Get-Content -LiteralPath $data -Raw)
    }

    if (-not $Machine) {
        $publisherKey = "HKCU:\Software\$((Get-Item $userRecord).GetValue('Publisher'))\TaenggeuPet"
        # A conflicting record must never trigger a second default install.
        try {
            Set-Item -LiteralPath $publisherKey -Value "$Directory-conflict"
            Invoke-Nsis $installer '/S' 2
        } finally { Set-Item -LiteralPath $publisherKey -Value $Directory }
        Assert-Unchanged
        $original = Get-Acl -LiteralPath $Directory
        $sid = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        try {
            & icacls.exe $Directory /deny "*${sid}:(WD)"
            if ($LASTEXITCODE) { throw 'Failed to deny file creation.' }
            Invoke-Nsis $installer '/S' 2
        } finally { Set-Acl -LiteralPath $Directory -AclObject $original }
        Assert-Unchanged
        foreach ($file in @($image, $remove)) {
            $fileAcl = Get-Acl -LiteralPath $file
            try {
                & icacls.exe $Directory /deny "*${sid}:(DC)"
                if ($LASTEXITCODE) { throw 'Failed to deny delete-child.' }
                & icacls.exe $file /deny "*${sid}:(DE)"
                if ($LASTEXITCODE) { throw 'Failed to deny DELETE.' }
                Invoke-Nsis $installer '/S' 2
            } finally {
                Set-Acl -LiteralPath $file -AclObject $fileAcl
                Set-Acl -LiteralPath $Directory -AclObject $original
            }
            Assert-Unchanged
            $lock = [IO.File]::Open($file, 'Open', 'Read', 'Read')
            try { Invoke-Nsis $installer '/S' 1 } finally { $lock.Dispose() }
            Assert-Unchanged
        }
    } elseif ($elevated) {
        $owner = [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
        if ($owner -ne 'S-1-5-18') {
            try {
                & icacls.exe $image /setowner "*$owner"
                if ($LASTEXITCODE) { throw 'Failed to create personal owner fixture.' }
                Invoke-Nsis $installer $machineArguments 2
            } finally {
                & icacls.exe $image /setowner '*S-1-5-32-544'
                if ($LASTEXITCODE) { throw 'Failed to restore machine ownership.' }
            }
            Assert-Unchanged
        }
        $link = Join-Path $Directory 'hardlink-test.exe'
        New-Item -ItemType HardLink -Path $link -Target $image | Out-Null
        try { Invoke-Nsis $installer $machineArguments 2 } finally { Remove-Item -LiteralPath $link }
        Assert-Unchanged
    } else {
        Write-Host 'Decline UAC once. Then approve the upgrade and uninstall.'
        Invoke-Nsis $installer '/S' 1
        Assert-Unchanged
    }

    if ($InteractiveUpgrade) {
        $app = Start-Process -FilePath $image -WorkingDirectory $Directory -PassThru
        try {
            if (-not $app.WaitForInputIdle(30000) -or $app.HasExited) { throw 'App not ready.' }
            Write-Host 'Approve shutdown and clear Run on Finish. Do not select another folder.'
            Invoke-Nsis $installer ''
            if (-not $app.WaitForExit(5000) -or $app.ExitCode -ne 0) { throw 'Expected clean app exit.' }
        } finally { $app.Dispose() }
    } elseif (-not $Machine -and $Directory -eq $legacyDirectory) {
        # Reproduce the v0.6.0 registration mismatch without weakening the
        # independent uninstall-command check. Setup must rewrite canonical values.
        Set-Item -LiteralPath $publisherKey -Value ('"{0}\"' -f $Directory)
        Invoke-Nsis $installer
    } else {
        Invoke-Nsis $installer
    }
    Assert-Installed @expected -Version $Version
    if ((Get-FileHash -LiteralPath $remove).Hash -eq $beforeRemove) {
        throw 'Expected the candidate uninstaller even for a same-version upgrade.'
    }
    Assert-Equal 'User data' 'keep' (Get-Content -LiteralPath $data -Raw)
    if (Get-ChildItem -LiteralPath $Directory -Filter 'tgp-*.tmp') { throw 'Probe leaked.' }
    Remove-Item -LiteralPath $data
    Invoke-Uninstall $Directory
}

$phase = 'clean runner preflight'
try {
    foreach ($path in ($cleanPaths + $machineParent)) {
        if (Test-Path -LiteralPath $path) {
            throw "Expected a clean runner, but '$path' already exists."
        }
    }

    if ($UpgradeFrom -ne '0.1.0') {
        $phase = "v$UpgradeFrom upgrade matrix"
        Test-RecentUpgrade $defaultDirectory $false
        Test-RecentUpgrade $legacyDirectory $false
        if ($UserOnly) { return }
        Test-RecentUpgrade $machineDirectory $true
        # Use a direct child so even an unelevated operator can verify cleanup.
        $custom = Join-Path $env:ProgramFiles 'TaenggeuPet Smoke Custom'
        if (Test-Path -LiteralPath $custom) { throw 'Custom machine fixture already exists.' }
        $directories += $custom
        $cleanPaths += $custom
        Test-RecentUpgrade $custom $true
        return
    }

    $phase = "fresh v$Version install"
    Invoke-Nsis -Path $installer
    Assert-Installed -Directory $defaultDirectory -Version $Version -ScopeMarker '1'

    $phase = "fresh v$Version uninstall"
    Invoke-Uninstall -Directory $defaultDirectory

    $phase = 'legacy v0.1.0 install'
    Invoke-Nsis -Path $legacyInstaller -Arguments "/S /D=$legacyDirectory"
    Assert-Installed -Directory $legacyDirectory -Version '0.1.0' -ScopeMarker ''

    $phase = 'silent upgrade with locked legacy executable'
    $legacyBinary = Join-Path $legacyDirectory 'TaenggeuPet.exe'
    $legacyBinaryHash = (Get-FileHash -LiteralPath $legacyBinary).Hash
    # Hold a real write/delete-denying handle in the smoke runner, with no GUI required.
    $lock = [IO.File]::Open($legacyBinary, 'Open', 'Read', 'Read')
    try {
        Invoke-Nsis -Path $installer -ExpectedExitCode 1
        Assert-Installed -Directory $legacyDirectory -Version '0.1.0' -ScopeMarker ''
        Assert-Equal 'Locked executable SHA-256' $legacyBinaryHash (Get-FileHash -LiteralPath $legacyBinary).Hash
    } finally {
        $lock.Dispose()
    }

    $phase = 'locked uninstaller preserves legacy app'
    $lock = [IO.File]::Open((Join-Path $legacyDirectory 'uninstall.exe'), 'Open', 'Read', 'Read')
    try {
        Invoke-Nsis -Path $installer -ExpectedExitCode 1
        Assert-Equal 'Unchanged executable' $legacyBinaryHash (Get-FileHash -LiteralPath $legacyBinary).Hash
    } finally { $lock.Dispose() }

    $phase = 'reject unrelated process before shutdown'
    Invoke-Nsis -Path $installer -Arguments "/S /TAENGUPDATE /TAENGPID=$PID /TAENGNONCE=$([guid]::NewGuid().ToString('N'))" -ExpectedExitCode 2
    Assert-Installed -Directory $legacyDirectory -Version '0.1.0' -ScopeMarker ''
    $sentinel = Join-Path $legacyDirectory 'user-data.txt'
    Set-Content -LiteralPath $sentinel -Value 'preserve' -NoNewline
    if ($InteractiveUpgrade) {
        Write-Host 'Cancel this upgrade before installation.'
        Invoke-Nsis -Path $installer -Arguments '' -ExpectedExitCode 1
        Assert-Installed -Directory $legacyDirectory -Version '0.1.0' -ScopeMarker ''
    }

    $phase = "in-place v$Version upgrade"
    if ($InteractiveUpgrade) {
        $app = Start-Process -FilePath $legacyBinary -WorkingDirectory $legacyDirectory -PassThru
        try {
            if (-not $app.WaitForInputIdle(30000) -or $app.HasExited) {
                throw 'The legacy app did not reach its Windows message loop.'
            }
            Write-Host 'Advance setup on the runner desktop. Leave the legacy app running for setup to close and clear Run TaenggeuPet on the final page.'
            Invoke-Nsis -Path $installer -Arguments ''
            if (-not $app.WaitForExit(5000) -or $app.ExitCode -ne 0) {
                throw 'Expected the legacy app to exit cleanly during interactive setup.'
            }
        } finally {
            $app.Dispose()
        }
    } else {
        Invoke-Nsis -Path $installer
    }
    Assert-Installed -Directory $legacyDirectory -Version $Version -ScopeMarker '1'

    if ($InteractiveUpgrade) {
        $phase = 'cooperative in-place reinstall and restart'
        Test-CooperativeRestart $legacyDirectory
        Assert-Installed -Directory $legacyDirectory -Version $Version -ScopeMarker '1'
    }
    Assert-Equal 'Preserved data' 'preserve' (Get-Content -Raw -LiteralPath $sentinel)
    Remove-Item -LiteralPath $sentinel
    $phase = "upgraded v$Version uninstall"
    Invoke-Uninstall -Directory $legacyDirectory

    if (-not $elevated) {
        $phase = 'declined UAC from standard user'
        Write-Host 'Choose All users, then decline UAC.'
        Invoke-Nsis -Path $installer -Arguments '' -ExpectedExitCode 1
        foreach ($path in $cleanPaths) {
            if (Test-Path -LiteralPath $path) { throw "Cancelled setup left '$path'." }
        }
        $phase = 'protected default directory and machine upgrade'
        Write-Host 'Choose All users, approve UAC, keep the default location and clear Run TaenggeuPet.'
        Invoke-Nsis -Path $installer -Arguments ''
        Assert-Installed -Directory $machineDirectory -Version $Version -AllUsers
        Write-Host 'Decline UAC during this upgrade.'
        Invoke-Nsis -Path $installer -ExpectedExitCode 1
        Assert-Installed -Directory $machineDirectory -Version $Version -AllUsers
        Write-Host 'Approve UAC during the upgrade and uninstall.'
        Invoke-Nsis -Path $installer
        Assert-Installed -Directory $machineDirectory -Version $Version -AllUsers
        Invoke-Uninstall -Directory $machineDirectory
        return
    }

    $phase = 'reject unprotected machine destination'
    Invoke-Nsis -Path $installer -Arguments "$machineArguments /D=$defaultDirectory" -ExpectedExitCode 2
    foreach ($path in ($machineRecords + $directories)) {
        if (Test-Path -LiteralPath $path) {
            throw "Rejected machine install left '$path'."
        }
    }

    $phase = 'default machine install and uninstall'
    Invoke-Nsis -Path $installer -Arguments $machineArguments
    Assert-Installed -Directory $machineDirectory -Version $Version -AllUsers
    Invoke-Uninstall -Directory $machineDirectory

    $phase = 'create protected machine parent'
    New-Item -ItemType Directory -Path $machineParent | Out-Null
    # Ensure the fixture has the same trusted owner regardless of runner defaults.
    & icacls.exe $machineParent /setowner '*S-1-5-32-544'
    if ($LASTEXITCODE -ne 0) {
        throw "Could not set Administrators as the owner of '$machineParent'."
    }
    $phase = 'reject writable machine parent and junction'
    $writableParent = Join-Path $machineParent 'Writable'
    New-Item -ItemType Directory -Path $writableParent | Out-Null
    & icacls.exe $writableParent /setowner '*S-1-5-32-544'
    if ($LASTEXITCODE -ne 0) {
        throw "Could not set Administrators as the owner of '$writableParent'."
    }
    & icacls.exe $writableParent /grant '*S-1-5-32-545:(OI)(CI)M'
    if ($LASTEXITCODE -ne 0) {
        throw "Could not grant Users write access to '$writableParent'."
    }
    $unsafeDirectory = Join-Path $writableParent 'TaenggeuPet'
    Invoke-Nsis -Path $installer -Arguments "$machineArguments /D=$unsafeDirectory" -ExpectedExitCode 2
    $junction = Join-Path $machineParent 'Junction'
    New-Item -ItemType Junction -Path $junction -Target $machineParent | Out-Null
    $junctionDirectory = Join-Path $junction 'TaenggeuPet'
    Invoke-Nsis -Path $installer -Arguments "$machineArguments /D=$junctionDirectory" -ExpectedExitCode 2
    foreach ($path in ($machineRecords + $directories + $unsafeDirectory + $junctionDirectory)) {
        if (Test-Path -LiteralPath $path) {
            throw "Rejected machine install left '$path'."
        }
    }
    [IO.Directory]::Delete($junction)
    Remove-Item -LiteralPath $writableParent

    $phase = 'custom machine install in protected parent'
    Invoke-Nsis -Path $installer -Arguments "$machineArguments /D=$customMachineDirectory"
    Assert-Installed -Directory $customMachineDirectory -Version $Version -AllUsers

    $phase = 'machine rerun preserves registered custom destination'
    Invoke-Nsis -Path $installer -Arguments "$machineArguments /D=$machineDirectory"
    Assert-Installed -Directory $customMachineDirectory -Version $Version -AllUsers
    Invoke-Nsis -Path $installer
    Assert-Installed -Directory $customMachineDirectory -Version $Version -AllUsers

    $phase = 'custom machine uninstall'
    Invoke-Uninstall -Directory $customMachineDirectory
    Remove-Item -LiteralPath $machineParent
} catch {
    Write-Warning "Windows installer smoke test failed during '$phase'."
    if ($UpgradeFrom -ne '0.1.0') { throw }
    $ancestor = [IO.DirectoryInfo]::new($defaultDirectory)
    while ($null -ne $ancestor) {
        Write-Host "Destination ancestor: $($ancestor.FullName) ($($ancestor.Attributes))"
        $ancestor = $ancestor.Parent
    }
    foreach ($path in $cleanPaths) {
        Write-Host "Exists=$(Test-Path -LiteralPath $path -ErrorAction SilentlyContinue) $path"
    }
    foreach ($path in (@($userRecord) + $machineRecords)) {
        Get-ItemProperty -LiteralPath $path -ErrorAction SilentlyContinue | Format-List | Out-Host
    }
    foreach ($directory in $directories) {
        Get-ChildItem -LiteralPath $directory -Force -ErrorAction SilentlyContinue |
            Select-Object -Property @('Name', 'Length', 'LastWriteTime') | Format-Table | Out-Host
    }
    throw
}
