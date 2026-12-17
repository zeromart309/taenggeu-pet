#requires -Version 7.4
[CmdletBinding()]
param(
    [string]$Candidate = 'HEAD',
    [ValidateRange(5,120)][int]$Seconds = 30,
    [switch]$ManualDrag,
    [switch]$PrepareOnly
)
$ErrorActionPreference = 'Stop'
$PSNativeCommandUseErrorActionPreference = $true
$repo = (Resolve-Path "$PSScriptRoot/../..").Path
$base = '912d163d513a0f38cf8d17a22f24247d5cf5bd1e'
$head = git -C $repo rev-parse --verify --end-of-options "$Candidate^{commit}"
if (!$PrepareOnly -and !$IsWindows) { throw 'Use Windows with an unlocked interactive desktop.' }
$root = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) "pet-compare-$([guid]::NewGuid())")).FullName
Write-Host "Results and disposable archives: $root"

# Adapted from Actions 49995702159. Include only descendants of this launch.
function Get-PetSnapshot([int]$RootId) {
    $all = @(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe' OR Name='TaenggeuPet.exe'")
    $ids = @($RootId)
    do {
        $more = @($all | Where-Object { $_.ParentProcessId -in $ids -and $_.ProcessId -notin $ids } | ForEach-Object ProcessId)
        $ids += $more
    } while ($more.Count)
    $result = @{}
    foreach ($p in $all) {
        if ($p.ProcessId -notin $ids) { continue }
        $role = if ($p.ProcessId -eq $RootId) { 'native' } elseif ($p.CommandLine -match '--type=([^ ]+)') { $Matches[1] } else { 'browser' }
        $result[[int]$p.ProcessId] = @{role=$role;cpu=([double]$p.UserModeTime+[double]$p.KernelModeTime)/1e7;created=$p.CreationDate}
    }
    if (!$result.ContainsKey($RootId) -or 'renderer' -notin $result.Values.role) { throw 'Missing pet/WebView2 renderer' }
    return $result
}

function Set-PetPhase($App, $Dir, $Phase) {
    Set-Content "$Dir/phase" $Phase -Encoding ascii
    $wait = [Diagnostics.Stopwatch]::StartNew()
    while (!$App.HasExited -and $wait.Elapsed.TotalSeconds -lt 60) {
        Start-Sleep -Milliseconds 100
        if (Test-Path "$Dir/frames.jsonl") {
            try { $row = Get-Content "$Dir/frames.jsonl" -Tail 1 | ConvertFrom-Json } catch { continue }
            if ($row.started -eq $Phase) { return $row }
        }
    }
    throw "Probe did not acknowledge $Phase"
}

function Measure-PetPhase($App, $Dir, $Phase, $Rev) {
    Write-Host "$Rev $Phase ($Seconds seconds)"
    if ($Phase -eq 'manualDrag') { Read-Host 'Press Enter then drag the pet continuously until the phase ends' | Out-Null }
    $begin = Set-PetPhase $App $Dir $Phase
    $a = Get-PetSnapshot $App.Id
    $clock = [Diagnostics.Stopwatch]::StartNew()
    if ($Phase -eq 'mouse') {
        $old = [System.Windows.Forms.Cursor]::Position
        try {
            while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
                $x = [int](200 + 100 * [Math]::Sin(5 * $clock.Elapsed.TotalSeconds))
                [System.Windows.Forms.Cursor]::Position = [Drawing.Point]::new($x,100)
                Start-Sleep -Milliseconds 16
            }
        } finally { [System.Windows.Forms.Cursor]::Position = $old }
    } elseif ($Phase -eq 'syntheticDrag') {
        $hwnd = [IntPtr]$begin.window
        if (!$hwnd) { throw 'Missing pet window' }
        while ($clock.Elapsed.TotalSeconds -lt $Seconds) {
            $x = [int](200 + 100 * [Math]::Sin(5 * $clock.Elapsed.TotalSeconds))
            if (![PetMotion]::SetWindowPos($hwnd, [IntPtr]::Zero, $x, 240, 0, 0, 21)) { throw 'Move failed' }
            Start-Sleep -Milliseconds 16
        }
    } else { Start-Sleep -Seconds $Seconds }
    $b = Get-PetSnapshot $App.Id
    $elapsed = $clock.Elapsed.TotalSeconds
    $row = Set-PetPhase $App $Dir "end-$Phase"
    if ($row.ended -ne $Phase -or $row.contextLost -or $row.frames -lt 3) { throw "No valid frames in $Phase" }
    if ($Phase -eq 'music' -and $row.musicFrames -lt 0.95*$row.frames) { throw 'Continuous music interrupted' }
    if ($Phase -eq 'mouse' -and $row.mode -in 'baseline','original' -and !$row.globalMoves) { throw 'No global motion delivered' }
    if ($Phase -like '*Drag' -and !$row.dragFrames) { throw 'No drag frames detected' }
    $cpu = @{}
    $processes = foreach ($key in $a.Keys) {
        if (!$b.ContainsKey($key) -or $a[$key].created -ne $b[$key].created) { continue }
        $role = $a[$key].role
        $percent = 100*($b[$key].cpu-$a[$key].cpu)/$elapsed
        $cpu[$role] += $percent
        @{pid=$key;role=$role;percent=$percent}
    }
    $stable = $processes.Count -eq $a.Count -and $a.Count -eq $b.Count
    if (!$stable) { Write-Warning 'Process tree changed. Repeat this sample.' }
    $gaps = @($row.gaps | Sort-Object)
    $summary = [ordered]@{
        rev=$Rev;phase=$Phase;stable=$stable;oneCorePercent=($cpu.Values | Measure-Object -Sum).Sum
        roles=$cpu;processes=$processes;cpuSeconds=$elapsed;fps=1000*$row.frames/$row.elapsedMs
        p50=$gaps[[Math]::Ceiling(.50*$gaps.Count)-1];p95=$gaps[[Math]::Ceiling(.95*$gaps.Count)-1];maxMs=$gaps[-1]
        quality=($row | Select-Object -ExcludeProperty gaps)
    }
    $summary | ConvertTo-Json -Depth 6 -Compress | Tee-Object -FilePath "$root/results.jsonl" -Append | Write-Host
    return $summary
}

if (!$PrepareOnly) {
    if (Get-Process -Name TaenggeuPet -ErrorAction SilentlyContinue) { throw 'Close the installed pet first.' }
    Add-Type -AssemblyName System.Windows.Forms
    Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
public static class PetMotion {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr w,IntPtr after,int x,int y,int cx,int cy,uint flags);
}
'@
    Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json | Set-Content "$root/gpu.json"
}
$original = @{}
foreach ($name in 'CARGO_TARGET_DIR','PET_PROBE','WEBVIEW2_USER_DATA_FOLDER') { $original[$name] = [Environment]::GetEnvironmentVariable($name) }
try {
    $env:CARGO_TARGET_DIR = "$root/target"
    foreach ($rev in @($base,$head)) {
        $dir = "$root/$rev"
        New-Item -ItemType Directory -Path $dir | Out-Null
        git -C $repo archive --format=tar --output="$root/source.tar" $rev
        tar -xf "$root/source.tar" -C $dir
        New-Item -ItemType File -Path "$dir/.render-archive" | Out-Null
        node "$PSScriptRoot/instrument.mjs" $dir
        if ($PrepareOnly) { continue }
        Push-Location $dir
        try {
            pnpm install --frozen-lockfile
            pnpm tauri build --no-bundle -- --locked
        } finally { Pop-Location }
        $env:PET_PROBE = "$dir/measure"
        $env:WEBVIEW2_USER_DATA_FOLDER = "$dir/webview"
        New-Item -ItemType Directory -Path $env:PET_PROBE | Out-Null
        '{"onboardingCompleted":true,"powerSaveFullscreen":false,"hideOnFullscreen":false,"soundEnabled":false,"fpsCap":60}' | Set-Content "$env:PET_PROBE/settings.json"
        $app = Start-Process "$root/target/release/TaenggeuPet.exe" -PassThru -WorkingDirectory $dir
        try {
            $null = Set-PetPhase $app $env:PET_PROBE warmup
            Start-Sleep -Seconds 15
            $drag = if ($ManualDrag) { 'manualDrag' } else { 'syntheticDrag' }
            foreach ($phase in 'music','idle','mouse',$drag) {
                $result = Measure-PetPhase $app $env:PET_PROBE $phase $rev
                if ($phase -eq 'music') {
                    $q = $result.quality
                    $quality = $q | Select-Object renderer,width,height,dpr,aa,shadows,realtime,shadowType,particles,cap | ConvertTo-Json -Compress
                    if ($rev -eq $base) { $reference = $quality; $adapter = $q.renderer }
                    elseif ($q.mode -notin 'saver','original' -or $q.renderer -ne $adapter) { throw 'Auto mode unavailable or renderer changed' }
                    elseif ($q.mode -eq 'original' -and $quality -ne $reference) { throw 'Original quality or adapter mismatch' }
                }
            }
            $null = Set-PetPhase $app $env:PET_PROBE done
        } finally {
            if (!$app.HasExited) { $app.Kill($true); $app.WaitForExit() }
        }
    }
} finally {
    foreach ($name in $original.Keys) { [Environment]::SetEnvironmentVariable($name,$original[$name]) }
}
