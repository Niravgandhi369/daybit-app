<#
.SYNOPSIS
  DAYBIT NIGHT-07 / NIGHT-08 / NIGHT-09 Reusable Native Windows Acceptance Harness.
  Launches a 100% isolated disposable daybit-desktop.exe instance using debug-only
  test seams (DAYBIT_DB_PATH, DAYBIT_INSTANCE_MUTEX, DAYBIT_LOG_DIR, WEBVIEW2_USER_DATA_FOLDER)
  without touching the owner's active DEV PREVIEW, database, WebView2 profile, or startup registry.
#>
param(
  [string]$ExePath = "P:\Downloads\Project\daybit-night-isolated\.cargo-target\debug\daybit-desktop.exe",
  [string]$ReportPath = "",
  [int]$StartupTimeoutSec = 25,
  [switch]$TestDuplicateInstance,
  [switch]$TestWindowLifecycle,
  [switch]$TestInteractiveUia,
  [switch]$CaptureScreenshots,
  [switch]$KeepArtifacts
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path $ExePath)) {
  throw "Isolated binary not found at '$ExePath'. Build daybit-desktop first."
}
$resolvedExe = (Resolve-Path $ExePath).Path

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type -AssemblyName UIAutomationTypes

Add-Type @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public static class DaybitNativeWin32 {
  public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

  [DllImport("user32.dll")]
  public static extern bool IsWindowVisible(IntPtr hWnd);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

  [DllImport("user32.dll")]
  public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

  [DllImport("user32.dll")]
  public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

  [DllImport("user32.dll")]
  public static extern bool IsIconic(IntPtr hWnd);

  [DllImport("user32.dll")]
  public static extern bool MoveWindow(IntPtr hWnd, int X, int Y, int nWidth, int nHeight, bool bRepaint);

  [DllImport("user32.dll")]
  public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

  [DllImport("user32.dll")]
  public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);

  [StructLayout(LayoutKind.Sequential)]
  public struct RECT {
    public int Left;
    public int Top;
    public int Right;
    public int Bottom;
  }

  public const int SW_MINIMIZE = 6;
  public const int SW_RESTORE = 9;
  public const uint WM_CLOSE = 0x0010;

  public static List<IntPtr> FindWindowsForPid(uint targetPid) {
    var result = new List<IntPtr>();
    EnumWindows((hWnd, lParam) => {
      uint pid = 0;
      GetWindowThreadProcessId(hWnd, out pid);
      if (pid == targetPid) {
        var sb = new StringBuilder(256);
        GetWindowText(hWnd, sb, sb.Capacity);
        if (sb.Length > 0) {
          result.Add(hWnd);
        }
      }
      return true;
    }, IntPtr.Zero);
    return result;
  }
}
"@

function Get-OwnedProcessTree {
  param([int]$RootPid)
  $all = Get-CimInstance Win32_Process | Select-Object ProcessId, ParentProcessId, Name, ExecutablePath, WorkingSetSize, PrivatePageCount, HandleCount, ThreadCount
  $ownedIds = New-Object System.Collections.Generic.HashSet[int]
  [void]$ownedIds.Add($RootPid)
  $changed = $true
  while ($changed) {
    $changed = $false
    foreach ($p in $all) {
      if ($ownedIds.Contains([int]$p.ParentProcessId) -and -not $ownedIds.Contains([int]$p.ProcessId)) {
        [void]$ownedIds.Add([int]$p.ProcessId)
        $changed = $true
      }
    }
  }
  return @($all | Where-Object { $ownedIds.Contains([int]$_.ProcessId) })
}

function Save-WindowScreenshot {
  param([IntPtr]$Hwnd, [string]$OutPath)
  $rect = New-Object DaybitNativeWin32+RECT
  if (-not [DaybitNativeWin32]::GetWindowRect($Hwnd, [ref]$rect)) {
    return $false
  }
  $w = $rect.Right - $rect.Left
  $h = $rect.Bottom - $rect.Top
  if ($w -le 0 -or $h -le 0) {
    return $false
  }
  $bmp = New-Object System.Drawing.Bitmap($w, $h)
  $gfx = [System.Drawing.Graphics]::FromImage($bmp)
  $hdc = $gfx.GetHdc()
  # PW_RENDERFULLCONTENT (0x00000002) captures WebView2 content cleanly without stealing foreground focus
  $ok = [DaybitNativeWin32]::PrintWindow($Hwnd, $hdc, 2)
  $gfx.ReleaseHdc($hdc)
  if (-not $ok) {
    $gfx.CopyFromScreen($rect.Left, $rect.Top, 0, 0, (New-Object System.Drawing.Size($w, $h)))
  }
  $bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
  $gfx.Dispose()
  $bmp.Dispose()
  return (Test-Path $OutPath)
}

$runId = "$(Get-Date -Format 'yyyyMMdd-HHmmss')-$PID"
$runDir = Join-Path $env:TEMP "daybit-native-accept-$runId"
$dbPath = Join-Path $runDir "daybit.isolated.db"
$udfDir = Join-Path $runDir "ebwebview"
$logDir = Join-Path $runDir "logs"
$shotDir = Join-Path $runDir "screenshots"
New-Item -ItemType Directory -Force -Path $runDir, $udfDir, $logDir, $shotDir | Out-Null

$mutexName = "Local\app.daybit.desktop.night_accept_$runId.lock"
if ([string]::IsNullOrWhiteSpace($ReportPath)) {
  $ReportPath = Join-Path $runDir "native-acceptance-result.json"
}

$result = [ordered]@{
  runId = $runId
  exePath = $resolvedExe
  isolatedDbPath = $dbPath
  isolatedLogDir = $logDir
  isolatedWebViewDir = $udfDir
  isolatedMutex = $mutexName
  startedAt = (Get-Date).ToString("o")
  checks = [ordered]@{}
  screenshots = @()
  logErrors = @()
  updaterWarnings = @()
  processTreeSummary = $null
  passed = $false
}

$proc = $null
try {
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $resolvedExe
  $psi.WorkingDirectory = Split-Path -Parent $resolvedExe
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.EnvironmentVariables["DAYBIT_DB_PATH"] = $dbPath
  $psi.EnvironmentVariables["DAYBIT_INSTANCE_MUTEX"] = $mutexName
  $psi.EnvironmentVariables["DAYBIT_LOG_DIR"] = $logDir
  $psi.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"] = $udfDir
  if ($TestInteractiveUia) {
    $psi.EnvironmentVariables["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = "--force-renderer-accessibility"
  }

  $proc = [System.Diagnostics.Process]::Start($psi)
  if (-not $proc) {
    throw "Failed to start isolated daybit-desktop process."
  }

  # Wait for isolated DB creation and window discovery
  $hwnd = [IntPtr]::Zero
  $deadline = (Get-Date).AddSeconds($StartupTimeoutSec)
  while ((Get-Date) -lt $deadline) {
    if ($proc.HasExited) {
      $stderr = $proc.StandardError.ReadToEnd()
      throw "Isolated process exited prematurely with code $($proc.ExitCode). Stderr: $stderr"
    }
    $wins = [DaybitNativeWin32]::FindWindowsForPid([uint32]$proc.Id)
    foreach ($w in $wins) {
      if ([DaybitNativeWin32]::IsWindowVisible($w)) {
        $hwnd = $w
        break
      }
    }
    if ($hwnd -ne [IntPtr]::Zero -and (Test-Path $dbPath)) {
      break
    }
    Start-Sleep -Milliseconds 300
  }

  $result.checks["processStartedAndOwned"] = (-not $proc.HasExited) -and ($proc.Path -eq $resolvedExe)
  $result.checks["isolatedDbCreated"] = (Test-Path $dbPath)
  $result.checks["windowDiscovered"] = ($hwnd -ne [IntPtr]::Zero)

  if (-not $result.checks["windowDiscovered"]) {
    throw "Timed out waiting for visible Daybit window for owned PID $($proc.Id)."
  }

  # Allow WebView2 initial render to settle
  Start-Sleep -Seconds 2

  # Inspect UI Automation accessibility root
  $uiaRoot = [System.Windows.Automation.AutomationElement]::FromHandle($hwnd)
  $result.checks["uiaAccessible"] = ($null -ne $uiaRoot -and $uiaRoot.Current.Name -like "*Daybit*")
  $result.checks["windowTitle"] = if ($uiaRoot) { $uiaRoot.Current.Name } else { "" }

  if ($CaptureScreenshots) {
    $mainShot = Join-Path $shotDir "native-main.png"
    if (Save-WindowScreenshot -Hwnd $hwnd -OutPath $mainShot) {
      $result.screenshots += $mainShot
    }
  }

  if ($TestDuplicateInstance) {
    $dupPsi = New-Object System.Diagnostics.ProcessStartInfo
    $dupPsi.FileName = $resolvedExe
    $dupPsi.WorkingDirectory = Split-Path -Parent $resolvedExe
    $dupPsi.UseShellExecute = $false
    $dupPsi.RedirectStandardOutput = $true
    $dupPsi.RedirectStandardError = $true
    $dupPsi.EnvironmentVariables["DAYBIT_DB_PATH"] = $dbPath
    $dupPsi.EnvironmentVariables["DAYBIT_INSTANCE_MUTEX"] = $mutexName
    $dupPsi.EnvironmentVariables["DAYBIT_LOG_DIR"] = $logDir
    $dupPsi.EnvironmentVariables["WEBVIEW2_USER_DATA_FOLDER"] = $udfDir
    $dupProc = [System.Diagnostics.Process]::Start($dupPsi)
    $exited = $dupProc.WaitForExit(6000)
    $result.checks["duplicateInstanceBlocked"] = ($exited -and $dupProc.ExitCode -eq 0)
    if (-not $exited) {
      try { $dupProc.Kill() } catch {}
    }
  }

  if ($TestWindowLifecycle) {
    [void][DaybitNativeWin32]::ShowWindow($hwnd, [DaybitNativeWin32]::SW_MINIMIZE)
    Start-Sleep -Milliseconds 400
    $isMin = [DaybitNativeWin32]::IsIconic($hwnd)
    [void][DaybitNativeWin32]::ShowWindow($hwnd, [DaybitNativeWin32]::SW_RESTORE)
    Start-Sleep -Milliseconds 500
    $isRestored = -not [DaybitNativeWin32]::IsIconic($hwnd)
    $result.checks["minimizeAndRestore"] = ($isMin -and $isRestored)

    $rectBefore = New-Object DaybitNativeWin32+RECT
    [void][DaybitNativeWin32]::GetWindowRect($hwnd, [ref]$rectBefore)
    [void][DaybitNativeWin32]::MoveWindow($hwnd, $rectBefore.Left, $rectBefore.Top, 1024, 700, $true)
    Start-Sleep -Milliseconds 400
    $rectAfter = New-Object DaybitNativeWin32+RECT
    [void][DaybitNativeWin32]::GetWindowRect($hwnd, [ref]$rectAfter)
    $wAfter = $rectAfter.Right - $rectAfter.Left
    $hAfter = $rectAfter.Bottom - $rectAfter.Top
    $result.checks["windowResizeResponsive"] = ($wAfter -ge 960 -and $hAfter -ge 640)

    if ($CaptureScreenshots) {
      $resizedShot = Join-Path $shotDir "native-resized.png"
      if (Save-WindowScreenshot -Hwnd $hwnd -OutPath $resizedShot) {
        $result.screenshots += $resizedShot
      }
    }
  }

  if ($TestInteractiveUia) {
    $btnCond = New-Object System.Windows.Automation.PropertyCondition(
      [System.Windows.Automation.AutomationElement]::ControlTypeProperty,
      [System.Windows.Automation.ControlType]::Button
    )
    $buttons = $uiaRoot.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    $result.checks["uiaExposedButtonCount"] = $buttons.Count

    $invokedNav = @()
    foreach ($label in @("App Usage", "Website Usage", "Activity Timeline", "Idle Detection", "Classification", "Study", "Reports", "Settings & Privacy", "Overview")) {
      $match = $null
      foreach ($b in $buttons) {
        if ($b.Current.Name -like "*$label*") {
          $match = $b
          break
        }
      }
      if ($null -ne $match) {
        $invPat = $null
        if ($match.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invPat)) {
          $invPat.Invoke()
          Start-Sleep -Milliseconds 250
          $invokedNav += $label
        }
      }
    }
    $result.checks["uiaNavigatedDashboards"] = ($invokedNav -join ", ")
    $result.checks["uiaInteractiveNavigation"] = ($invokedNav.Count -eq 9)

    # Toggle Light/Dark theme and Blue/Green accent via UIA InvokePattern without global input
    $themeToggled = $false
    $accentToggled = $false
    $allAfterNav = $uiaRoot.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
    foreach ($el in $allAfterNav) {
      $name = $el.Current.Name
      if (-not $themeToggled -and ($name -like "*Light*" -or $name -like "*Dark*")) {
        $invPat = $null
        if ($el.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invPat)) {
          $invPat.Invoke()
          Start-Sleep -Milliseconds 350
          $themeToggled = $true
        }
      }
      if (-not $accentToggled -and ($name -like "*Green*" -or $name -like "*Blue*")) {
        $targetEl = $el
        $invPat = $null
        $selPat = $null
        if ($targetEl.TryGetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern, [ref]$invPat)) {
          $invPat.Invoke()
          Start-Sleep -Milliseconds 300
          $accentToggled = $true
        } elseif ($targetEl.TryGetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern, [ref]$selPat)) {
          $selPat.Select()
          Start-Sleep -Milliseconds 300
          $accentToggled = $true
        }
      }
      if ($themeToggled -and $accentToggled) { break }
    }
    $result.checks["uiaThemeToggled"] = $themeToggled
    $result["uiaAccentToggledInfo"] = $accentToggled
    if ($CaptureScreenshots) {
      $themeShot = Join-Path $shotDir "native-uia-interactive.png"
      if (Save-WindowScreenshot -Hwnd $hwnd -OutPath $themeShot) {
        $result.screenshots += $themeShot
      }
    }
  }

  # Collect owned process-tree telemetry
  $tree = Get-OwnedProcessTree -RootPid $proc.Id
  $totalWsMb = [Math]::Round((($tree | Measure-Object -Property WorkingSetSize -Sum).Sum) / 1MB, 2)
  $totalPrivMb = [Math]::Round((($tree | Measure-Object -Property PrivatePageCount -Sum).Sum) / 1MB, 2)
  $totalHandles = ($tree | Measure-Object -Property HandleCount -Sum).Sum
  $totalThreads = ($tree | Measure-Object -Property ThreadCount -Sum).Sum
  $result.processTreeSummary = [ordered]@{
    processCount = $tree.Count
    workingSetMb = $totalWsMb
    privateMb = $totalPrivMb
    handles = $totalHandles
    threads = $totalThreads
  }

  # Graceful shutdown via WM_CLOSE on owned window
  [void][DaybitNativeWin32]::PostMessage($hwnd, [DaybitNativeWin32]::WM_CLOSE, [IntPtr]::Zero, [IntPtr]::Zero)
  $gracefulExit = $proc.WaitForExit(8000)
  $result.checks["gracefulShutdown"] = $gracefulExit

  # Inspect isolated log files for fatal/unexpected errors (distinguishing expected offline updater warnings)
  $logFiles = Get-ChildItem -Path $logDir -Filter "*.log" -ErrorAction SilentlyContinue
  foreach ($lf in $logFiles) {
    $hits = Select-String -Path $lf.FullName -Pattern "\[(ERROR|PANIC)\]|FATAL|init_database" -ErrorAction SilentlyContinue
    foreach ($h in $hits) {
      if ($h.Line -match "tauri_plugin_updater::updater") {
        $result.updaterWarnings += $h.Line
      } else {
        $result.logErrors += $h.Line
      }
    }
  }
  $result.checks["zeroBackendFatalErrors"] = ($result.logErrors.Count -eq 0)

  $allTrue = $true
  foreach ($k in $result.checks.Keys) {
    if ($result.checks[$k] -is [bool] -and -not $result.checks[$k]) {
      $allTrue = $false
    }
  }
  $result.passed = $allTrue
}
finally {
  if ($proc -and -not $proc.HasExited) {
    & taskkill /T /F /PID $proc.Id 2>&1 | Out-Null
  }
  $result.finishedAt = (Get-Date).ToString("o")
  $reportDir = Split-Path -Parent $ReportPath
  if ($reportDir -and -not (Test-Path $reportDir)) {
    New-Item -ItemType Directory -Force -Path $reportDir | Out-Null
  }
  $result | ConvertTo-Json -Depth 6 | Set-Content -Path $ReportPath -Encoding UTF8
  if (-not $KeepArtifacts) {
    Start-Sleep -Milliseconds 300
    Remove-Item -Path $runDir -Recurse -Force -ErrorAction SilentlyContinue
  }
}

Write-Output ($result | ConvertTo-Json -Depth 6)
if (-not $result.passed) {
  exit 1
}
