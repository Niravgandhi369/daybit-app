[CmdletBinding()]
param(
    [string]$Phase = 'Snapshot',
    [ValidateRange(1, 15)][int]$Samples = 1,
    [switch]$IncludeOtherWebViews
)

$projectDir = Split-Path -Parent $PSScriptRoot
$devExe = Join-Path $projectDir 'src-tauri\target\debug\daybit-desktop.exe'
$devProfile = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'app.daybit.desktop.dev\EBWebView'
$profilePattern = '(?:^|\s)--user-data-dir=(?:"{0}(?:\\[^"]*)?"|{0}(?:\\[^\s"]*)?)(?=\s|$)' -f [regex]::Escape($devProfile)
$sessionId = (Get-Process -Id $PID).SessionId
$timer = [Diagnostics.Stopwatch]::StartNew()

for ($sample = 1; $sample -le $Samples; $sample++) {
    $processes = @(Get-CimInstance Win32_Process -Filter "SessionId = $sessionId AND (Name = 'daybit-desktop.exe' OR Name = 'msedgewebview2.exe')" -ErrorAction Stop)
    $devTree = @{}
    foreach ($process in $processes) {
        if ($process.ExecutablePath -eq $devExe) {
            $devTree[[int]$process.ProcessId] = @{ Process = $process; Evidence = 'DEV executable path' }
        } elseif ($process.Name -eq 'msedgewebview2.exe' -and $process.CommandLine -match $profilePattern) {
            $devTree[[int]$process.ProcessId] = @{ Process = $process; Evidence = 'DEV user-data directory' }
        }
    }

    do {
        $added = $false
        foreach ($process in $processes) {
            $id = [int]$process.ProcessId
            if ($process.Name -ne 'msedgewebview2.exe' -or $devTree.ContainsKey($id)) { continue }
            $parent = $devTree[[int]$process.ParentProcessId]
            if ($parent -and $parent.Process.CreationDate -le $process.CreationDate) {
                $devTree[$id] = @{ Process = $process; Evidence = 'Verified parent PID' }
                $added = $true
            }
        }
    } while ($added)

    $rows = foreach ($process in $processes) {
        $id = [int]$process.ProcessId
        $entry = $devTree[$id]
        if (!$entry -and (!$IncludeOtherWebViews -or $process.Name -ne 'msedgewebview2.exe')) { continue }
        $live = Get-Process -Id $id -ErrorAction SilentlyContinue
        if (!$live -or $live.ProcessName -ne [IO.Path]::GetFileNameWithoutExtension($process.Name)) { continue }

        $role = if ($process.Name -eq 'daybit-desktop.exe') { 'Tauri host' }
        elseif (!$process.CommandLine) { 'Unknown' }
        elseif ($process.CommandLine -match '(?:^|\s)--utility-sub-type=([^\s"]+)') { $Matches[1] }
        elseif ($process.CommandLine -match '(?:^|\s)--type=([^\s"]+)') { $Matches[1] }
        else { 'Browser' }

        [pscustomobject]@{
            PID = $id
            Parent = $process.ParentProcessId
            Role = $role
            WorkingMiB = [math]::Round($live.WorkingSet64 / 1MB, 1)
            PrivateMiB = [math]::Round($live.PrivateMemorySize64 / 1MB, 1)
            Attribution = if ($entry) { $entry.Evidence } else { 'Unattributed' }
        }
    }

    Write-Host ('{0:HH:mm:ss.fff} {1} ({2:N1}s)' -f (Get-Date), $Phase, $timer.Elapsed.TotalSeconds)
    $rows | Sort-Object Attribution, Parent, PID | Format-Table -AutoSize
    $daybitWebViews = @($rows | Where-Object { $_.Role -ne 'Tauri host' -and $_.Attribution -ne 'Unattributed' })
    if ($daybitWebViews.Count -gt 0) {
        $working = ($daybitWebViews | Measure-Object WorkingMiB -Sum).Sum
        $private = ($daybitWebViews | Measure-Object PrivateMiB -Sum).Sum
        Write-Host ('DEV WebView2 ({0}): {1:N1} MiB summed working set, {2:N1} MiB private memory' -f $daybitWebViews.Count, $working, $private)
    } else {
        Write-Host 'No verified DEV PREVIEW WebView2 processes in this session.'
    }
    if ($sample -lt $Samples) { Start-Sleep -Seconds 1 }
}
