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
        if ($restartRequested -and !$parent.WaitForExit(10000)) {
            $restartError = $true
        } elseif ($restartRequested) {
            try {
                $launch = [Diagnostics.ProcessStartInfo]::new()
                $launch.FileName = $env:TAENG_UPDATER_EXE
                $launch.WorkingDirectory = [IO.Path]::GetDirectoryName($env:TAENG_UPDATER_EXE)
                $launch.UseShellExecute = $false
                $restarted = [Diagnostics.Process]::Start($launch)
                if (!$restarted -or $restarted.WaitForExit(1500)) { $restartError = $true }
                if ($restarted) { $restarted.Dispose() }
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
    # After the WebView exits only the helper can report a failed handoff.
    $messages = switch ([Globalization.CultureInfo]::CurrentUICulture.TwoLetterISOLanguageName) {
        'zh' { '安装失败，请重试。', '更新已取消。', '文件仍被占用，请退出其他泰蛋实例。', '请从原目录重新打开泰蛋。' }
        'ko' { '설치 실패. 다시 시도하세요.', '업데이트가 취소되었습니다.', '파일이 사용 중입니다. 다른 인스턴스를 종료하세요.', '원래 폴더에서 앱을 다시 여세요.' }
        'ja' { 'インストール失敗。再試行してください。', '更新がキャンセルされました。', 'ファイルが使用中です。他のアプリを終了してください。', '元のフォルダーからアプリを開いてください。' }
        default { 'Setup failed. Retry.', 'Update cancelled.', 'Files in use. Close other TaenggeuPet instances.', 'Reopen TaenggeuPet from its original folder.' }
    }
    $message = switch ($status) {
        0 { '' }
        1 { $messages[1] }
        4 { $messages[2] }
        default { "$($messages[0]) ($status)" }
    }
    if ($restartError) { $message += " $($messages[3])" }
    Add-Type -AssemblyName System.Windows.Forms
    $null = [Windows.Forms.MessageBox]::Show($message, 'TaenggeuPet Update', 'OK', 'Error')
}
exit $status
