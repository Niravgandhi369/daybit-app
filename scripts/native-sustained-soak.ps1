<#
.SYNOPSIS
  DAYBIT NIGHT-10 Sustained Native Runtime Observation Harness.
  Runs an isolated daybit-desktop.exe instance for a bounded elapsed duration,
  periodically exercising window minimize/restore/resize and sampling owned
  process-tree WorkingSet, PrivateBytes, Handles, Threads, DB size, and temp files.
#>
param(
  [string]$ExePath = "P:\Downloads\Project\daybit-night-isolated\.cargo-target\debug\daybit-desktop.exe",
  [string]$ReportPath = "P:\Downloads\Project\daybit-night-isolated\.night-artifacts\night10-soak-result.json",
  [int]$DurationSeconds = 240,
  [int]$SampleIntervalSeconds = 20
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path $ExePath)) {
  throw "Isolated binary not found at '$ExePath'."
}
$resolvedExe = (Resolve-Path $ExePath).Path

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class SoakWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
  public const int SW_MINIMIZE = 6;
  public const int SW_RESTORE = 9;
  public const uint WM_CLOSE = 0x0010;

  public static IntPtr FindVisibleWindowForPid(uint targetPid) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((hWnd, lParam) => {
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == targetPid && IsWindowVisible(hWnd)) {
        var sb = new StringBuilder(256);
        GetWindowText(hWnd, sb, sb.Capacity);
        if (sb.Length > 0) {
          found = hWnd;
          return false;
        }
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@

function Get-OwnedTreeStats {
  param([int]$RootPid)
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, WorkingSetSize, PrivatePageCount, HandleCount, ThreadCount, KernelModeTime, UserModeTime
  $owned = New-Object System.Collections.Generic.HashSet[int]
  [void]$owned.Add($RootPid)
  $changed = $true
  while ($changed) {
    $changed = $false
    foreach ($p in $all) {
      if ($owned.Contains([int]$p.ParentProcessId) -and -not $owned.Contains([int]$p.ProcessId)) {
        [void]$owned.Add([int]$p.ProcessId)
        $changed = $true
      }
    }
  }
  $tree = @($all | Where-Object { $owned.Contains([int]$_.ProcessId) })
  $cpu100ns = (($tree | ForEach-Object { [double]$_.KernelModeTime + [double]$_.UserModeTime }) | Measure-Object -Sum).Sum
  return [ordered]@{
    processCount = $tree.Count
    cpuSeconds = [Math]::Round($cpu100ns / 10000000.0, 2)
    workingSetMb = [Math]::Round((($tree | Measure-Object -Property WorkingSetSize -Sum).Sum) / 1MB, 2)
    privateMb = [Math]::Round((($tree | Measure-Object -Property PrivatePageCount -Sum).Sum) / 1MB, 2)
    handles = ($tree | Measure-Object -Property HandleCount -Sum).Sum
    threads = ($tree | Measure-Object -Property ThreadCount -Sum).Sum
  }
}

$runId = "$(Get-Date -Format 'yyyyMMdd-HHmmss')-$PID"
$runDir = Join-Path $env:TEMP "daybit-night10-soak-$runId"
$dbPath = Join-Path $runDir "daybit.soak.db"
$udfDir = Join-Path $runDir "ebwebview"
$logDir = Join-Path $runDir "logs"
New-Item -ItemType Directory -Force -Path $runDir, $udfDir, $logDir | Out-Null

$samples = @()
$proc = $null
$startedAt = Get-Date
$passed = $false
$logErrors = @()

try {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $resolvedExe
  $psi.WorkingDirectory = Split-Path -Parent $resolvedExe
  $psi.UseShellExecute = $false
  $psi.EnvironmentVariables["DAYBIT_DB_PATH"] = $dbPath
  $psi.EnvironmentVariables["DAYBIT_INSTANCE_MUTEX"] = "Local\app.daybit.desktop.night10_soak_$runId.lock"
  $psi.EnvironmentVariables["DAYBIT_LOG_DIR"] = $logDir
  $psi.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"] = $udfDir

  $proc = [System.Diagnostics.Process]::Start($psi)
  $hwnd = [IntPtr]::Zero
  $initDeadline = (Get-Date).AddSeconds(25)
  while ((Get-Date) -lt $initDeadline) {
    if ($proc.HasExited) { throw "Soak process exited unexpectedly with code $($proc.ExitCode)" }
    $hwnd = [SoakWin32]::FindVisibleWindowForPid([uint32]$proc.Id)
    if ($hwnd -ne [IntPtr]::Zero -and (Test-Path $dbPath)) { break }
    Start-Sleep -Milliseconds 300
  }
  if ($hwnd -eq [IntPtr]::Zero) { throw "Timed out waiting for soak window." }

  $endTime = (Get-Date).AddSeconds($DurationSeconds)
  $iteration = 0
  while ((Get-Date) -lt $endTime) {
    if ($proc.HasExited) { throw "Soak process terminated mid-soak at iteration $iteration with exit code $($proc.ExitCode)" }
    $iteration++
    $windowOpMs = $null
    if ($iteration % 2 -eq 0) {
      $sw = [System.Diagnostics.Stopwatch]::StartNew()
      [void][SoakWin32]::ShowWindow($hwnd, [SoakWin32]::SW_MINIMIZE)
      Start-Sleep -Milliseconds 250
      [void][SoakWin32]::ShowWindow($hwnd, [SoakWin32]::SW_RESTORE)
      $sw.Stop()
      $windowOpMs = [Math]::Round($sw.Elapsed.TotalMilliseconds, 1)
    }

    $stats = Get-OwnedTreeStats -RootPid $proc.Id
    $dbBytes = if (Test-Path $dbPath) { (Get-Item $dbPath).Length } else { 0 }
    $walPath = "$dbPath-wal"
    $walBytes = if (Test-Path $walPath) { (Get-Item $walPath).Length } else { 0 }
    $logBytes = ((Get-ChildItem -Path $logDir -Filter "*.log" -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum)
    if ($null -eq $logBytes) { $logBytes = 0 }
    $tmpCount = @(Get-ChildItem -Path $runDir -Filter "*.tmp" -ErrorAction SilentlyContinue).Count
    $samples += [ordered]@{
      tSec = [Math]::Round(((Get-Date) - $startedAt).TotalSeconds, 1)
      processCount = $stats.processCount
      cpuSeconds = $stats.cpuSeconds
      workingSetMb = $stats.workingSetMb
      privateMb = $stats.privateMb
      handles = $stats.handles
      threads = $stats.threads
      windowOpMs = $windowOpMs
      dbBytes = $dbBytes
      walBytes = $walBytes
      logBytes = $logBytes
      tmpCount = $tmpCount
    }
    Start-Sleep -Seconds $SampleIntervalSeconds
  }

  [void][SoakWin32]::PostMessage($hwnd, [SoakWin32]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
  $graceful = $proc.WaitForExit(10000)

  $logFiles = Get-ChildItem -Path $logDir -Filter "*.log" -ErrorAction SilentlyContinue
  foreach ($lf in $logFiles) {
    $hits = Select-String -Path $lf.FullName -Pattern "\[(ERROR|PANIC)\]|FATAL|init_database" -ErrorAction SilentlyContinue
    foreach ($h in $hits) {
      if ($h.Line -notmatch "tauri_plugin_updater::updater") {
        $logErrors += $h.Line
      }
    }
  }

  $first = $samples[0]
  $last = $samples[-1]
  $privDeltaMb = [Math]::Round($last.privateMb - $first.privateMb, 2)
  $handleDelta = $last.handles - $first.handles
  $passed = ($graceful -and $logErrors.Count -eq 0 -and $last.tmpCount -eq 0 -and $privDeltaMb -lt 150)

  $summary = [ordered]@{
    runId = $runId
    mode = "isolated-native-elapsed-soak-non-vite"
    durationSecondsConfigured = $DurationSeconds
    sampleIntervalSeconds = $SampleIntervalSeconds
    sampleCount = $samples.Count
    gracefulShutdown = $graceful
    privateMemoryDeltaMb = $privDeltaMb
    handleDelta = $handleDelta
    logErrorCount = $logErrors.Count
    passed = $passed
    samples = $samples
  }
  $reportDir = Split-Path -Parent $ReportPath
  if ($reportDir -and -not (Test-Path $reportDir)) { New-Item -ItemType Directory -Force -Path $reportDir | Out-Null }
  $summary | ConvertTo-Json -Depth 6 | Set-Content -Path $ReportPath -Encoding UTF8
  Write-Output ($summary | ConvertTo-Json -Depth 4)
}
finally {
  if ($proc -and -not $proc.HasExited) {
    & taskkill /T /F /PID $proc.Id 2>&1 | Out-Null
  }
  Start-Sleep -Milliseconds 300
  Remove-Item -Path $runDir -Recurse -Force -ErrorAction SilentlyContinue
}
if (-not $passed) { exit 1 }
