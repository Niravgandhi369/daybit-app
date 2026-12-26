# Stop ONLY the Daybit DEV PREVIEW process, preserving installed Daybit v1.0.1
$devProcesses = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "daybit-desktop.exe" -and ($_.ExecutablePath -like "*src-tauri\target\debug*" -or $_.CommandLine -like "*src-tauri\target\debug*")
}

if ($devProcesses) {
    foreach ($proc in $devProcesses) {
        Write-Host "Stopping Daybit [DEV PREVIEW] (PID: $($proc.ProcessId))..."
        Stop-Process -Id $proc.ProcessId -Force
    }
    Write-Host "Daybit [DEV PREVIEW] stopped successfully."
} else {
    Write-Host "No running Daybit [DEV PREVIEW] process found."
}

# Verify installed Daybit is untouched
$installedProcesses = Get-CimInstance Win32_Process | Where-Object {
    $_.Name -eq "daybit-desktop.exe" -and $_.ExecutablePath -notlike "*src-tauri\target\debug*"
}
if ($installedProcesses) {
    Write-Host "Installed Daybit v1.0.1 (PID: $($installedProcesses[0].ProcessId)) is running safely and untouched."
}
