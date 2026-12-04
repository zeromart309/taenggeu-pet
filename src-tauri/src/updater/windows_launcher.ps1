$ErrorActionPreference = 'Stop'
$status = 5
$restartError = $false
$restartRequested = $false
$parent = $null

try {
    $parent = [Diagnostics.Process]::GetProcessById([int]$env:TAENG_UPDATER_PID)
    # Pin the parent process object before launch, even after its PID can be reused.
    $null = $parent.Handle
    $installerLock = [IO.File]::Open(
        $env:TAENG_UPDATER_INSTALLER, [IO.FileMode]::Open, [IO.FileAccess]::Read, [IO.FileShare]::Read)
    try {
        $launch = [Diagnostics.ProcessStartInfo]::new()
        $launch.FileName = $env:TAENG_UPDATER_INSTALLER
        $launch.WorkingDirectory = [Environment]::SystemDirectory
        $launch.UseShellExecute = $true
        $launch.Arguments = "/TAENGUPDATE /TAENGPID=$env:TAENG_UPDATER_PID /TAENGNONCE=$env:TAENG_UPDATER_NONCE"
        $installer = $null
        try {
            $installer = [Diagnostics.Process]::Start($launch)
        } catch {
            $cause = $_.Exception.GetBaseException()
            $status = if ($cause -is [ComponentModel.Win32Exception] -and $cause.NativeErrorCode -eq 1223) { 1 } else { 3 }
        }
        if ($installer) {
            try {
                $installer.WaitForExit()
                $status = $installer.ExitCode
            } finally {
                $installer.Dispose()
            }
        } elseif ($status -eq 5) {
            $status = 3
        }
    } finally {
        $installerLock.Dispose()
    }
} catch {
    $status = 5
} finally {
    $restartRequested = [IO.File]::Exists($env:TAENG_UPDATER_HANDOFF)
    if ($parent) {
        if ($restartRequested -and $parent.WaitForExit(10000)) {
            try {
                $launch = [Diagnostics.ProcessStartInfo]::new()
                $launch.FileName = $env:TAENG_UPDATER_EXE
                $launch.WorkingDirectory = [IO.Path]::GetDirectoryName($env:TAENG_UPDATER_EXE)
                $launch.UseShellExecute = $false
                $null = [Diagnostics.Process]::Start($launch)
            } catch {
                $restartError = $true
            }
        }
        if ($parent.HasExited) {
            Remove-Item -LiteralPath $env:TAENG_UPDATER_DIR -Recurse -Force -ErrorAction SilentlyContinue
        }
        $parent.Dispose()
    }
}

if ($restartRequested -and ($status -ne 0 -or $restartError)) {
    $message = switch ($status) {
        0 { 'TaenggeuPet was updated.' }
        1 { 'The TaenggeuPet update was cancelled.' }
        2 { 'The TaenggeuPet installer failed.' }
        default { "The TaenggeuPet update failed (code $status)." }
    }
    if ($restartError) { $message += ' Windows could not restart TaenggeuPet.' }
    Add-Type -AssemblyName System.Windows.Forms
    $null = [Windows.Forms.MessageBox]::Show($message, 'TaenggeuPet Update', 'OK', 'Error')
}
exit $status
