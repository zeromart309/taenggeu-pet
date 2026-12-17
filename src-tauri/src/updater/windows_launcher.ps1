# Embedded via -EncodedCommand. Never interpolate paths into shell commands.
$ErrorActionPreference = 'Stop'
$target = $env:TAENG_UPDATER_EXE
$nonce = $env:TAENG_UPDATER_NONCE
$directory = [IO.Path]::GetDirectoryName($target)
$stage = [IO.Path]::Combine($directory, ".taeng-$nonce.tmp")
$backup = [IO.Path]::Combine($directory, "TaenggeuPet-recovery-$nonce.exe")
$child = $null
$status = 2
$failure = $null

function Open-Verified($path, $expected) {
    if ([IO.File]::GetAttributes($path) -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
    $file = [IO.File]::Open($path, 'Open', 'Read', 'Read')
    try {
        $hash = [Security.Cryptography.SHA256]::Create()
        $actual = [BitConverter]::ToString($hash.ComputeHash($file)).Replace('-', '')
        if ($actual -ne $expected) { throw 'Executable changed' }
        return $file
    } catch { $file.Dispose(); throw }
    finally { if ($hash) { $hash.Dispose() } }
}

function Start-Verified($expected, $probe) {
    $lock = Open-Verified $target $expected
    try {
        $launch = [Diagnostics.ProcessStartInfo]::new()
        $launch.FileName = $target
        $launch.WorkingDirectory = $directory
        $launch.UseShellExecute = $false
        if ($probe) { $launch.EnvironmentVariables['TAENG_HEALTH'] = $nonce }
        return [Diagnostics.Process]::Start($launch)
    } finally { $lock.Dispose() }
}

function Restore-Previous {
    for ($i = 0; $i -lt 40; $i++) {
        try {
            if ([IO.File]::Exists($target)) {
                [IO.File]::Replace($backup, $target, $stage)
            } else {
                [IO.File]::Move($backup, $target)
            }
            return
        } catch { if ($i -eq 39) { throw }; Start-Sleep -Milliseconds 250 }
    }
}

try {
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent()
    $principal = [Security.Principal.WindowsPrincipal]::new($identity)
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
        throw 'Refusing elevated replacement'
    }
    $parent = [Diagnostics.Process]::GetProcessById([int]$env:TAENG_UPDATER_PID)
    $null = $parent.Handle
    $ready = [Threading.EventWaitHandle]::OpenExisting("Local\TaenggeuPet.UpdateReady.$nonce")
    $health = [Threading.EventWaitHandle]::new($false, 'ManualReset', "Local\TaenggeuPet.Health.$nonce")
    $staged = Open-Verified $stage $env:TAENG_DIGEST
    try {
        $null = $ready.Set()
        if (!$parent.WaitForExit(30000)) { throw 'App still running' }
    } finally { $staged.Dispose() }

    $status = 3
    # Check every directory again after parent exit. A changed path or
    # different original image cancels replacement, including concurrent updates.
    for ($dir = [IO.DirectoryInfo]::new($directory); $null -ne $dir; $dir = $dir.Parent) {
        if ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'Unexpected link' }
    }
    $previous = Open-Verified $target $env:TAENG_PREVIOUS
    $previous.Dispose()
    if ([IO.File]::Exists($backup)) { throw 'Recovery name in use' }
    try {
        [IO.File]::Replace($stage, $target, $backup)
        $child = Start-Verified $env:TAENG_DIGEST $true
        for ($i = 0; $i -lt 180 -and !$child.HasExited; $i++) {
            if ($health.WaitOne(250)) { break }
        }
        if (!$health.WaitOne(0) -or $child.WaitForExit(2500)) { throw 'Startup failed' }
        $status = 0
    } catch {
        if ($child -and !$child.HasExited) {
            $child.Kill()
            if (!$child.WaitForExit(10000)) { throw 'New process still running' }
        }
        if ([IO.File]::Exists($backup)) {
            $old = Open-Verified $backup $env:TAENG_PREVIOUS
            $old.Dispose()
            Restore-Previous
        }
        $null = Start-Verified $env:TAENG_PREVIOUS $false
        $status = 4
        throw
    }
    [IO.File]::Delete($backup)
} catch {
    if ($status -eq 4) {
        $failure = "更新失败，已恢复原版本。若目录不可写，请自行移到仅你可写的本地文件夹。Update failed. Previous version restored. If access was denied, move the EXE to your own writable folder."
    } elseif ($status -eq 3) {
        $failure = "请手动重新打开原版本。Reopen the previous version manually: $target"
        if ([IO.File]::Exists($backup)) { $failure = "请保留备份并手动恢复。Restore this backup manually: $backup" }
    }
} finally {
    try { [IO.File]::Delete($stage) } catch {}
}
if ($failure) {
    Add-Type -AssemblyName System.Windows.Forms
    $null = [Windows.Forms.MessageBox]::Show($failure, 'TaenggeuPet')
}
exit $status
