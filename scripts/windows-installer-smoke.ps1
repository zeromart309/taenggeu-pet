#Requires -Version 7.0

[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [string] $InstallerPath,

    [Parameter(Mandatory)]
    [string] $LegacyInstallerPath,

    [Parameter(Mandatory)]
    [string] $Version
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

if (-not $IsWindows -or -not [Environment]::Is64BitProcess) {
    throw 'Run this smoke test in 64-bit PowerShell on a clean, disposable Windows runner.'
}

$installer = (Resolve-Path -LiteralPath $InstallerPath).ProviderPath
$legacyInstaller = (Resolve-Path -LiteralPath $LegacyInstallerPath).ProviderPath
$legacyHash = 'd87f247c9b520af9cb5fe16330b2ec0a303232c7412c6371acf85ef6a7dc5155'
$actualLegacyHash = (Get-FileHash -LiteralPath $legacyInstaller -Algorithm SHA256).Hash
if ($actualLegacyHash -ne $legacyHash) {
    throw "Expected the published v0.1.0 installer at '$legacyInstaller' with SHA-256 $legacyHash, got $actualLegacyHash."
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
$directories = @($defaultDirectory, $legacyDirectory, $machineDirectory)
$desktop = [Environment]::GetFolderPath('DesktopDirectory', 'DoNotVerify')
$programs = [Environment]::GetFolderPath('Programs', 'DoNotVerify')
$shortcuts = @(
    (Join-Path $desktop 'TaenggeuPet.lnk')
    (Join-Path $programs 'TaenggeuPet.lnk')
    (Join-Path $programs 'TaenggeuPet\TaenggeuPet.lnk')
)
$cleanPaths = @($userRecord) + $machineRecords + $directories + $shortcuts

function Invoke-SilentNsis {
    param([string] $Path, [string] $Arguments = '/S')

    Write-Host "Running '$Path' $Arguments"
    # NSIS expects an unquoted /D path as the final argument, including spaces.
    $process = Start-Process -FilePath $Path -ArgumentList $Arguments -PassThru
    try {
        if (-not $process.WaitForExit(300000)) {
            try {
                $process.Kill($true)
            } catch {
                Write-Warning "Could not terminate PID $($process.Id) and its children. $_"
            }
            throw "'$Path' timed out after 300 seconds (PID $($process.Id))."
        }
        if ($process.ExitCode -ne 0) {
            throw "'$Path' exited with code $($process.ExitCode)."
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
    param([string] $Directory, [string] $Version, [string] $ScopeMarker)

    $binary = Get-Item -LiteralPath (Join-Path $Directory 'TaenggeuPet.exe')
    $uninstaller = Get-Item -LiteralPath (Join-Path $Directory 'uninstall.exe')
    $versionInfo = $binary.VersionInfo
    $fileVersion = "$($versionInfo.FileMajorPart).$($versionInfo.FileMinorPart).$($versionInfo.FileBuildPart)"
    Assert-Equal 'Executable file version' $Version $fileVersion

    $record = Get-Item -LiteralPath $userRecord
    Assert-Equal 'DisplayName' 'TaenggeuPet' ($record.GetValue('DisplayName'))
    Assert-Equal 'DisplayVersion' $Version ($record.GetValue('DisplayVersion'))
    Assert-Equal 'InstallLocation' ('"{0}"' -f $Directory) ($record.GetValue('InstallLocation'))
    Assert-Equal 'MainBinaryName' $binary.Name ($record.GetValue('MainBinaryName'))
    Assert-Equal 'UninstallString' ('"{0}"' -f $uninstaller.FullName) ($record.GetValue('UninstallString'))
    Assert-Equal 'CurrentUser marker' $ScopeMarker ($record.GetValue('CurrentUser'))
    Assert-Equal 'AllUsers marker' '' ($record.GetValue('AllUsers'))

    $publisher = $record.GetValue('Publisher')
    if ([string]::IsNullOrWhiteSpace($publisher)) {
        throw "Publisher is missing from '$userRecord'."
    }
    $locationRecord = Get-Item -LiteralPath "HKCU:\Software\$publisher\TaenggeuPet"
    Assert-Equal 'Registered install directory' $Directory ($locationRecord.GetValue(''))

    foreach ($path in ($machineRecords + $directories)) {
        if ($path -ne $Directory -and (Test-Path -LiteralPath $path)) {
            throw "Unexpected parallel or machine installation at '$path'."
        }
    }
    Write-Host "Verified TaenggeuPet $Version at '$Directory' and its HKCU registration."
}

function Invoke-Uninstall {
    param([string] $Directory)

    Invoke-SilentNsis -Path (Join-Path $Directory 'uninstall.exe')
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

$phase = 'clean runner preflight'
try {
    foreach ($path in $cleanPaths) {
        if (Test-Path -LiteralPath $path) {
            throw "Expected a clean runner, but '$path' already exists."
        }
    }

    $phase = "fresh v$Version install"
    Invoke-SilentNsis -Path $installer
    Assert-Installed -Directory $defaultDirectory -Version $Version -ScopeMarker '1'

    $phase = "fresh v$Version uninstall"
    Invoke-Uninstall -Directory $defaultDirectory

    $phase = 'legacy v0.1.0 install'
    Invoke-SilentNsis -Path $legacyInstaller -Arguments "/S /D=$legacyDirectory"
    Assert-Installed -Directory $legacyDirectory -Version '0.1.0' -ScopeMarker ''

    $phase = "in-place v$Version upgrade"
    Invoke-SilentNsis -Path $installer
    Assert-Installed -Directory $legacyDirectory -Version $Version -ScopeMarker '1'

    $phase = "upgraded v$Version uninstall"
    Invoke-Uninstall -Directory $legacyDirectory
} catch {
    Write-Warning "Windows installer smoke test failed during '$phase'."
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
            Select-Object Name, Length, LastWriteTime | Format-Table | Out-Host
    }
    throw
}
