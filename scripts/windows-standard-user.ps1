# Only for disposable GitHub-hosted Windows runners. Keep signing in a separate runner step.
param([Parameter(Mandatory)][ValidateSet('Build','Smoke')][string]$Phase)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
if ($env:GITHUB_ACTIONS -ne 'true' -or $env:RUNNER_OS -ne 'Windows' -or !$env:TAENGGEU_UPDATER_PUBLIC_KEY -or $env:TAURI_SIGNING_PRIVATE_KEY -or $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD -or $env:TAURI_SIGNING_PRIVATE_KEY_PATH) {
    throw 'Expected a disposable hosted runner with only the public updater key.'
}
$root = 'C:\tg-ci'
$credentials = Join-Path $env:RUNNER_TEMP 'tg-user.xml'
if ($Phase -eq 'Build') {
    $user = 'tg' + [guid]::NewGuid().ToString('N').Substring(0,12)
    $password = ConvertTo-SecureString ("Aa1!" + [guid]::NewGuid().ToString()) -AsPlainText -Force
    New-LocalUser -Name $user -Password $password | Out-Null
    Add-LocalGroupMember -SID 'S-1-5-32-545' -Member $user
    [pscredential]::new("$env:COMPUTERNAME\$user", $password) | Export-Clixml $credentials
    New-Item -ItemType Directory -Path $root | Out-Null
    git archive -o "$env:RUNNER_TEMP\source.tar" HEAD
    tar -xf "$env:RUNNER_TEMP\source.tar" -C $root
    # Give this account its own tools and dependency tree, without access to runner credentials.
    $toolchain = rustc --print sysroot
    Copy-Item -Recurse $toolchain "$root\rust"
    Copy-Item (Get-Command node.exe).Source "$root\node.exe"
    npm install --prefix "$root\tools" "pnpm@$env:PNPM_VERSION" --no-audit --no-fund
    $env:TAENGGEU_UPDATER_PUBLIC_KEY.Trim() | Set-Content "$root\public.txt"
    icacls $root /grant "${user}:(OI)(CI)M" /T /Q
} else {
    Copy-Item release-assets "$root\signed" -Recurse
}
$credential = Import-Clixml $credentials
$log = "$env:RUNNER_TEMP\$Phase.log"
$err = "$log.err"
try {
    $process = Start-Process -FilePath "$PSHOME\pwsh.exe" -Credential $credential -LoadUserProfile -WorkingDirectory $root `
        -ArgumentList "-NoProfile -NonInteractive -File $root\scripts\windows-single-exe.ps1 $Phase" `
        -RedirectStandardOutput $log -RedirectStandardError $err -PassThru
    $process.WaitForExit()
    Get-Content $log
    Get-Content $err
    if ($process.ExitCode -ne 0) { throw "$Phase failed under standard account ($($process.ExitCode))" }
    if ($Phase -eq 'Build') {
        New-Item -ItemType Directory release-assets | Out-Null
        Copy-Item "$root\src-tauri\target\release\TaenggeuPet.exe" "release-assets\TaenggeuPet-$env:VERSION-windows-x64.exe"
    }
} finally {
    if ($Phase -eq 'Smoke') {
        Remove-LocalUser -Name ($credential.GetNetworkCredential().UserName)
        Remove-Item $credentials
    }
}
