# Daybit DEV PREVIEW - Robust Native PowerShell Launcher
# Ensures safe startup, exact process ownership, mutex serialization, Vite readiness, isolated profile, and persistent diagnostic logs.

[CmdletBinding()]
param(
    [switch]$Restart = $false,
    [int]$Port = 5173,
    [string]$ProjectRootOverride = ""
)

$ErrorActionPreference = "Continue"

# 1. Resolve project directories
$scriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectDir = Split-Path -Parent $scriptDir
if (Test-Path (Join-Path $scriptDir "package.json")) {
    $projectDir = $scriptDir
}
if ($ProjectRootOverride -and (Test-Path $ProjectRootOverride)) {
    $projectDir = $ProjectRootOverride
}
$projectDir = [IO.Path]::GetFullPath($projectDir)

$logPath = Join-Path $scriptDir "dev-preview-launcher.log"
$timestamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"

# Bounded diagnostic log retention (cap at 512 KB)
if ((Test-Path $logPath) -and ((Get-Item $logPath).Length -gt 512KB)) {
    Get-Content $logPath -Tail 200 | Set-Content $logPath -Force -ErrorAction SilentlyContinue
}

function Write-LauncherLog {
    param(
        [string]$Message,
        [string]$Level = "INFO",
        [ConsoleColor]$Color = [ConsoleColor]::White
    )
    $formatted = "[$timestamp][$Level] $Message"
    try {
        Add-Content -Path $logPath -Value $formatted -ErrorAction SilentlyContinue
    } catch {}
    Write-Host " $Message" -ForegroundColor $Color
}

function Stop-OwnedProcessTree {
    param(
        [int]$RootPid,
        [datetime]$ExpectedStartAfter
    )
    if ($RootPid -le 0) { return }
    $rootProc = Get-CimInstance Win32_Process -Filter "ProcessId=$RootPid" -ErrorAction SilentlyContinue
    if (-not $rootProc) { return }
    if ($rootProc.CreationDate -and $rootProc.CreationDate -lt $ExpectedStartAfter.AddSeconds(-2)) {
        return
    }
    $children = Get-CimInstance Win32_Process -Filter "ParentProcessId=$RootPid" -ErrorAction SilentlyContinue
    foreach ($child in $children) {
        Stop-OwnedProcessTree -RootPid ([int]$child.ProcessId) -ExpectedStartAfter $ExpectedStartAfter
    }
    Stop-Process -Id $RootPid -Force -ErrorAction SilentlyContinue
}

function Test-OwnedViteListener {
    param(
        [int]$TargetPort,
        [string]$ExpectedProjectDir
    )
    $portOwner = Get-NetTCPConnection -LocalPort $TargetPort -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
    if (-not $portOwner) {
        return @{ Listening = $false; Owned = $false; Pid = 0; Name = "" }
    }
    $ownerPid = [int]$portOwner.OwningProcess
    $ownerProc = Get-CimInstance Win32_Process -Filter "ProcessId=$ownerPid" -ErrorAction SilentlyContinue
    $ownerName = if ($ownerProc) { $ownerProc.Name } else { "unknown" }
    $cmd = if ($ownerProc -and $ownerProc.CommandLine) { $ownerProc.CommandLine } else { "" }

    $isNodeVite = ($ownerName -eq "node.exe" -and $cmd -match "vite")
    $matchesRepo = $false
    if ($isNodeVite) {
        $escapedDir = [Regex]::Escape($ExpectedProjectDir)
        if ($cmd -match $escapedDir) {
            $matchesRepo = $true
        } elseif ($ownerProc.ParentProcessId) {
            $parentProc = Get-CimInstance Win32_Process -Filter "ProcessId=$($ownerProc.ParentProcessId)" -ErrorAction SilentlyContinue
            if ($parentProc -and $parentProc.CommandLine -and $parentProc.CommandLine -match $escapedDir) {
                $matchesRepo = $true
            }
        }
        if (-not $matchesRepo) {
            try {
                $resp = Invoke-WebRequest -Uri "http://127.0.0.1:$TargetPort/" -UseBasicParsing -TimeoutSec 2 -ErrorAction SilentlyContinue
                if ($resp -and $resp.Content -match "Daybit") {
                    $matchesRepo = $true
                }
            } catch {}
        }
    }

    return @{
        Listening = $true
        Owned = ($isNodeVite -and $matchesRepo)
        Pid = $ownerPid
        Name = $ownerName
    }
}

Write-Host ""
Write-Host " ============================================================" -ForegroundColor Cyan
Write-Host "   DAYBIT [DEV PREVIEW] - Launcher" -ForegroundColor Cyan
Write-Host " ============================================================" -ForegroundColor Cyan
Write-Host ""

Write-LauncherLog "Launcher initiated in: $projectDir (Port=$Port)" "INFO" ([ConsoleColor]::Gray)

# Serialize concurrent shortcut invocations with a named per-user mutex
$mutexName = "Local\DaybitDevPreviewLauncherMutex_$Port"
$launcherMutex = New-Object System.Threading.Mutex($false, $mutexName)
$hasMutex = $false
try {
    try {
        $hasMutex = $launcherMutex.WaitOne(15000)
    } catch [System.Threading.AbandonedMutexException] {
        $hasMutex = $true
    }
    if (-not $hasMutex) {
        Write-LauncherLog "Another Daybit DEV PREVIEW launcher invocation is still in progress. Exiting safely." "WARN" ([ConsoleColor]::Yellow)
        exit 1
    }

    $expectedExePath = [IO.Path]::GetFullPath((Join-Path $projectDir "src-tauri\target\debug\daybit-desktop.exe"))

    # 2. Check existing DEV PREVIEW processes matching the exact repository executable
    $devProcesses = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq "daybit-desktop.exe" -and $_.ExecutablePath -and ([IO.Path]::GetFullPath($_.ExecutablePath) -ieq $expectedExePath)
    }

    if ($devProcesses) {
        foreach ($proc in $devProcesses) {
            $p = Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue
            if (-not $p -or $p.HasExited) { continue }

            if ($Restart) {
                Write-LauncherLog "Restart requested. Stopping existing DEV PREVIEW (PID $($proc.ProcessId))..." "WARN" ([ConsoleColor]::Yellow)
                Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
                Start-Sleep -Milliseconds 600
            } else {
                # Existing healthy instance (visible OR minimized to system tray): restore/focus via single-instance signal
                Write-LauncherLog "Daybit DEV PREVIEW is already running (PID $($proc.ProcessId)). Activating existing instance via single-instance signal..." "INFO" ([ConsoleColor]::Green)
                if (Test-Path $expectedExePath) {
                    $localAppDataRestore = [Environment]::GetFolderPath("LocalApplicationData")
                    $env:WEBVIEW2_USER_DATA_FOLDER = Join-Path $localAppDataRestore "app.daybit.desktop.dev\EBWebView"
                    Start-Process -FilePath $expectedExePath -WorkingDirectory (Join-Path $projectDir "src-tauri") | Out-Null
                } elseif ($p.MainWindowHandle -ne 0) {
                    try {
                        Add-Type -AssemblyName Microsoft.VisualBasic -ErrorAction SilentlyContinue
                        [Microsoft.VisualBasic.Interaction]::AppActivate($proc.ProcessId)
                    } catch {}
                }
                Write-Host ""
                Write-Host " [+] Existing Daybit DEV PREVIEW instance activated without creating duplicate." -ForegroundColor Green
                Write-Host ""
                exit 0
            }
        }
    }

    # Verify installed production Daybit or other instances remain untouched
    $otherDaybit = Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | Where-Object {
        $_.Name -eq "daybit-desktop.exe" -and (-not $_.ExecutablePath -or [IO.Path]::GetFullPath($_.ExecutablePath) -ine $expectedExePath)
    }
    if ($otherDaybit) {
        Write-LauncherLog "Other Daybit instance (PID $($otherDaybit[0].ProcessId)) is running safely and untouched." "INFO" ([ConsoleColor]::DarkGray)
    }

    # 3. Check Vite Development Server on configured Port
    $portCheck = Test-OwnedViteListener -TargetPort $Port -ExpectedProjectDir $projectDir
    if ($portCheck.Listening -and -not $portCheck.Owned) {
        Write-LauncherLog "Port $Port is occupied by an unrelated or non-Daybit process ($($portCheck.Name), PID $($portCheck.Pid)). Aborting safely." "ERROR" ([ConsoleColor]::Red)
        exit 1
    }

    $isViteRunning = $portCheck.Owned
    if ($isViteRunning) {
        Write-LauncherLog "Daybit Vite development server is ready on port $Port (PID $($portCheck.Pid))." "OK" ([ConsoleColor]::Green)
    } else {
        Write-LauncherLog "Vite dev server is not running on port $Port. Starting HMR-isolated Vite..." "INFO" ([ConsoleColor]::Cyan)

        $localViteCmd = Join-Path $projectDir "node_modules\.bin\vite.cmd"
        $viteProc = $null
        $spawnTime = Get-Date
        try {
            $env:DAYBIT_DISABLE_HMR = "1"
            $env:DAYBIT_DEV_PORT = "$Port"
            if (Test-Path $localViteCmd) {
                $viteProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"$localViteCmd`" --port $Port --strictPort" -WorkingDirectory $projectDir -WindowStyle Minimized -PassThru
            } else {
                $pnpmCmd = "pnpm"
                $pnpmCheck = Get-Command "pnpm" -ErrorAction SilentlyContinue
                if (-not $pnpmCheck) {
                    $npmPnpm = Join-Path $env:APPDATA "npm\pnpm.cmd"
                    if (Test-Path $npmPnpm) { $pnpmCmd = $npmPnpm }
                }
                $viteProc = Start-Process -FilePath "cmd.exe" -ArgumentList "/c `"$pnpmCmd`" dev" -WorkingDirectory $projectDir -WindowStyle Minimized -PassThru
            }
            Write-LauncherLog "Spawned HMR-isolated Vite process (PID $($viteProc.Id), DAYBIT_DISABLE_HMR=1). Waiting for port $Port..." "INFO" ([ConsoleColor]::Gray)
        } catch {
            Write-LauncherLog "Failed to spawn Vite dev server: $_" "ERROR" ([ConsoleColor]::Red)
            exit 1
        }

        # Resilient polling loop: wait up to 60 seconds for owned Vite to respond
        $timeoutSeconds = 60
        $stopwatch = [System.Diagnostics.Stopwatch]::StartNew()
        while (-not $isViteRunning -and $stopwatch.Elapsed.TotalSeconds -lt $timeoutSeconds) {
            Start-Sleep -Milliseconds 500
            $check = Test-OwnedViteListener -TargetPort $Port -ExpectedProjectDir $projectDir
            if ($check.Owned) {
                $isViteRunning = $true
                break
            }
            if ($viteProc.HasExited) {
                break
            }
        }
        $stopwatch.Stop()

        if (-not $isViteRunning) {
            if ($viteProc) {
                Stop-OwnedProcessTree -RootPid ([int]$viteProc.Id) -ExpectedStartAfter $spawnTime
            }
            Write-LauncherLog "Vite development server failed to respond on port $Port after $([Math]::Round($stopwatch.Elapsed.TotalSeconds, 1))s." "ERROR" ([ConsoleColor]::Red)
            Write-Host ""
            Write-Host " [ERROR] Vite server could not be reached at http://127.0.0.1:$Port/" -ForegroundColor Red
            Write-Host " Check terminal for errors or run 'pnpm dev' manually to inspect build issues." -ForegroundColor Yellow
            Write-Host ""
            exit 1
        }
        Write-LauncherLog "Vite development server successfully connected on port $Port." "OK" ([ConsoleColor]::Green)
    }

    # 4. Configure Isolated WebView2 User Data Directory
    $localAppData = [Environment]::GetFolderPath("LocalApplicationData")
    $devUdf = Join-Path $localAppData "app.daybit.desktop.dev\EBWebView"
    if (-not (Test-Path $devUdf)) {
        New-Item -ItemType Directory -Path $devUdf -Force -ErrorAction SilentlyContinue | Out-Null
    }
    $env:WEBVIEW2_USER_DATA_FOLDER = $devUdf
    Write-LauncherLog "Configured isolated WebView2 user data directory: $devUdf" "INFO" ([ConsoleColor]::DarkGray)

    # 5. Verify Daybit dev executable exists
    if (-not (Test-Path $expectedExePath)) {
        Write-LauncherLog "Daybit dev preview executable not found at: $expectedExePath" "ERROR" ([ConsoleColor]::Red)
        Write-Host ""
        Write-Host " [ERROR] Binary missing: $expectedExePath" -ForegroundColor Red
        Write-Host " Please build the desktop binary using 'cargo build' inside src-tauri." -ForegroundColor Yellow
        Write-Host ""
        exit 1
    }

    # 6. Launch Daybit DEV PREVIEW
    $tauriDir = Join-Path $projectDir "src-tauri"
    Write-LauncherLog "Launching: $expectedExePath" "INFO" ([ConsoleColor]::Cyan)

    try {
        $appProcess = Start-Process -FilePath $expectedExePath -WorkingDirectory $tauriDir -PassThru
    } catch {
        Write-LauncherLog "Failed to start Daybit DEV PREVIEW process: $_" "ERROR" ([ConsoleColor]::Red)
        exit 1
    }

    # 7. Rapid crash / early termination verification
    Start-Sleep -Seconds 2
    if ($appProcess.HasExited) {
        $exitCode = $appProcess.ExitCode
        Write-LauncherLog "Daybit DEV PREVIEW exited prematurely with exit code: $exitCode" "ERROR" ([ConsoleColor]::Red)
        Write-Host ""
        Write-Host " [ERROR] The Daybit process terminated immediately (Exit Code: $exitCode)." -ForegroundColor Red
        Write-Host " Check application logs at: $env:APPDATA\app.daybit.desktop\logs" -ForegroundColor Yellow
        Write-Host ""
        if ($exitCode -ne 0) {
            exit $exitCode
        } else {
            exit 1
        }
    }

    Write-LauncherLog "Daybit DEV PREVIEW is running successfully (PID $($appProcess.Id))." "OK" ([ConsoleColor]::Green)
    Write-Host ""
    Write-Host " [+] Daybit DEV PREVIEW is active on your desktop (PID: $($appProcess.Id))." -ForegroundColor Green
    Write-Host " [+] Window Title: 'Daybit [DEV PREVIEW] - Activity Insights'" -ForegroundColor Green
    Write-Host " [+] Database: Isolated dev database (dev_data\daybit.dev.db)" -ForegroundColor Green
    Write-Host ""
    Write-Host " Launcher completed successfully." -ForegroundColor Cyan
    Write-Host " ============================================================" -ForegroundColor Cyan
    Write-Host ""

    exit 0
} finally {
    if ($hasMutex) {
        try { $launcherMutex.ReleaseMutex() } catch {}
    }
    $launcherMutex.Dispose()
}
