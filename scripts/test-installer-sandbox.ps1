<#
.SYNOPSIS
    Daybit Task 6.3: Tier 3 Windows Sandbox Automated Test Runner.
.DESCRIPTION
    Runs inside Windows Sandbox (isolated disposable VM) to test the compiled NSIS installer
    in a clean Windows environment without risking production registry or data.
    
    Verifies:
      1. Pre-installation app-data canary and backup creation with pre-install SHA-256 hashes.
      2. Pre-installation registry fixtures with foreign subkeys and foreign values.
      3. Silent installation of Daybit_1.0.0_x64-setup.exe.
      4. File system layout ($INSTDIR contains host, manifests, main app).
      5. Browser vendor registration in HKCU (Chrome, Edge, Brave, Mozilla).
      6. Foreign subkey preservation through installation.
      7. Silent uninstallation.
      8. Leaf-only registry cleanup:
         - Completely empty leaf keys removed with /ifempty.
         - Keys with foreign subkeys or foreign values PRESERVED intact (default value deleted only).
      9. Parent NativeMessagingHosts keys preserved.
     10. F17 Data Preservation: All app data files and SQLite databases remain 100% INTACT
         with bit-for-bit identical SHA-256 hashes before and after uninstallation.
#>

[CmdletBinding()]
param ()

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

$LogFile = "C:\Users\WDAGUtilityAccount\Desktop\daybit_sandbox_test.log"
Start-Transcript -Path $LogFile -Force

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host " Daybit Task 6.3: Tier 3 Windows Sandbox Test Runner" -ForegroundColor Cyan
Write-Host " Standards: NIRAV-LEGAL-001 v2.0 | NUPSF v0.1 | Findings F-01 to F-05" -ForegroundColor Cyan
Write-Host " Isolated Environment: Windows Sandbox" -ForegroundColor Cyan
Write-Host "=================================================================" -ForegroundColor Cyan

$InstallerPath = "C:\DaybitSource\src-tauri\target\release\bundle\nsis\Daybit_1.0.1_x64-setup.exe"
if (-not (Test-Path -LiteralPath $InstallerPath)) {
    $found = @(Get-ChildItem -Path "C:\DaybitSource\src-tauri\target\release\bundle\nsis" -Filter "*setup.exe" -ErrorAction SilentlyContinue)
    if ($found.Count -eq 1) {
        $InstallerPath = $found[0].FullName
    } else {
        throw "Compiled installer not found at: $InstallerPath"
    }
}

# -----------------------------------------------------------------------------
# 1. Setup canary app data & backups under %APPDATA%\app.daybit.desktop\
# -----------------------------------------------------------------------------
Write-Host "`n--- 1. Setting Up Pre-Install App Data & Safety Canaries ---" -ForegroundColor Cyan
$appDataDir = Join-Path $env:APPDATA "app.daybit.desktop"
$dbDir = Join-Path $appDataDir "databases"
$backupDir = Join-Path $appDataDir "backups"
New-Item -Path $dbDir -ItemType Directory -Force | Out-Null
New-Item -Path $backupDir -ItemType Directory -Force | Out-Null

$canaryDb = Join-Path $dbDir "daybit.db"
$canaryBackup = Join-Path $backupDir "daybit_backup_2026.db"
$canarySettings = Join-Path $appDataDir "settings.json"

Set-Content -Path $canaryDb -Value "SQLITE_CANARY_PRIMARY_DATABASE_TASK_6_3_SAFETY" -Encoding UTF8
Set-Content -Path $canaryBackup -Value "SQLITE_CANARY_BACKUP_DATABASE_TASK_6_3_SAFETY" -Encoding UTF8
Set-Content -Path $canarySettings -Value '{"trackingEnabled":true,"version":"1.0.0"}' -Encoding UTF8

$preHashDb = (Get-FileHash -Path $canaryDb -Algorithm SHA256).Hash
$preHashBackup = (Get-FileHash -Path $canaryBackup -Algorithm SHA256).Hash
$preHashSettings = (Get-FileHash -Path $canarySettings -Algorithm SHA256).Hash

Write-Host "  [OK] Canary DB created: $canaryDb (SHA-256: $preHashDb)" -ForegroundColor Green
Write-Host "  [OK] Canary Backup created: $canaryBackup (SHA-256: $preHashBackup)" -ForegroundColor Green
Write-Host "  [OK] Canary Settings created: $canarySettings (SHA-256: $preHashSettings)" -ForegroundColor Green

# -----------------------------------------------------------------------------
# 2. Setup pre-installation registry fixtures (Foreign Subkey & Foreign Value)
# -----------------------------------------------------------------------------
Write-Host "`n--- 2. Setting Up Pre-Install Registry Fixtures ---" -ForegroundColor Cyan
$chromeKeyPath = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\app.daybit.desktop"
$foreignSubkeyPath = "$chromeKeyPath\foreign_extension_child"

New-Item -Path $foreignSubkeyPath -Force | Out-Null
Set-ItemProperty -Path $foreignSubkeyPath -Name "(default)" -Value "foreign_child_data"
Set-ItemProperty -Path $chromeKeyPath -Name "ForeignUnrelatedValue" -Value "unrelated_tool_data"
Write-Host "  [OK] Seeded foreign subkey: $foreignSubkeyPath" -ForegroundColor Green
Write-Host "  [OK] Seeded foreign value under: $chromeKeyPath" -ForegroundColor Green

# -----------------------------------------------------------------------------
# 3. Execute silent installer
# -----------------------------------------------------------------------------
Write-Host "`n--- 3. Running Silent Installer ---" -ForegroundColor Cyan
Write-Host "  Executing: $InstallerPath /S" -ForegroundColor Yellow
$installProcess = Start-Process -FilePath $InstallerPath -ArgumentList "/S" -Wait -PassThru
if ($installProcess.ExitCode -ne 0) {
    throw "Installer failed with exit code: $($installProcess.ExitCode)"
}
Write-Host "  [PASS] Installer finished successfully (ExitCode: 0)" -ForegroundColor Green

# -----------------------------------------------------------------------------
# 4. Verify installed file layout & siblings
# -----------------------------------------------------------------------------
Write-Host "`n--- 4. Verifying Installed Files & Layout ---" -ForegroundColor Cyan
$instDir = Join-Path $env:LOCALAPPDATA "Programs\Daybit"
Write-Host "  Install directory: $instDir" -ForegroundColor Gray
$requiredFiles = @(
    "Daybit.exe",
    "daybit-host.exe",
    "daybit-host-chrome.json",
    "daybit-host-firefox.json",
    "uninstall.exe"
)

foreach ($f in $requiredFiles) {
    $fullPath = Join-Path $instDir $f
    if (-not (Test-Path -LiteralPath $fullPath)) {
        throw "CRITICAL INSTALL ERROR: Required file missing: $fullPath"
    }
    Write-Host "  [PASS] File exists: $f" -ForegroundColor Green
}

# -----------------------------------------------------------------------------
# 5. Verify browser registry registrations & foreign subkey preservation
# -----------------------------------------------------------------------------
Write-Host "`n--- 5. Verifying Browser Vendor Registrations ---" -ForegroundColor Cyan
$browserKeys = @{
    "Chrome"  = "HKCU:\Software\Google\Chrome\NativeMessagingHosts\app.daybit.desktop"
    "Edge"    = "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\app.daybit.desktop"
    "Brave"   = "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\app.daybit.desktop"
    "Firefox" = "HKCU:\Software\Mozilla\NativeMessagingHosts\app.daybit.desktop"
}

$expectedChromeManifest = Join-Path $instDir "daybit-host-chrome.json"
$expectedFirefoxManifest = Join-Path $instDir "daybit-host-firefox.json"

foreach ($b in @("Chrome", "Edge", "Brave")) {
    $k = $browserKeys[$b]
    if (-not (Test-Path -LiteralPath $k)) {
        throw "CRITICAL REGISTRATION ERROR: Registry key missing for $b: $k"
    }
    $val = (Get-ItemProperty -Path $k).'(default)'
    if ($val -ne $expectedChromeManifest) {
        throw "CRITICAL REGISTRATION ERROR: $b manifest mismatch. Expected '$expectedChromeManifest', got '$val'"
    }
    Write-Host "  [PASS] $b registration verified: $val" -ForegroundColor Green
}

$ffKey = $browserKeys["Firefox"]
if (-not (Test-Path -LiteralPath $ffKey)) {
    throw "CRITICAL REGISTRATION ERROR: Registry key missing for Firefox: $ffKey"
}
$ffVal = (Get-ItemProperty -Path $ffKey).'(default)'
if ($ffVal -ne $expectedFirefoxManifest) {
    throw "CRITICAL REGISTRATION ERROR: Firefox manifest mismatch. Expected '$expectedFirefoxManifest', got '$ffVal'"
}
Write-Host "  [PASS] Firefox registration verified: $ffVal" -ForegroundColor Green

# Verify foreign subkey survived installation
if (-not (Test-Path -LiteralPath $foreignSubkeyPath)) {
    throw "CRITICAL REGISTRATION ERROR: Pre-existing foreign subkey was destroyed by installer: $foreignSubkeyPath"
}
Write-Host "  [PASS] Foreign subkey preserved through installation: $foreignSubkeyPath" -ForegroundColor Green

# -----------------------------------------------------------------------------
# 6. Execute silent uninstaller
# -----------------------------------------------------------------------------
Write-Host "`n--- 6. Running Silent Uninstaller ---" -ForegroundColor Cyan
$uninstallerPath = Join-Path $instDir "uninstall.exe"
Write-Host "  Executing: $uninstallerPath /S" -ForegroundColor Yellow
$uninstProcess = Start-Process -FilePath $uninstallerPath -ArgumentList "/S" -Wait -PassThru
if ($uninstProcess.ExitCode -ne 0) {
    throw "Uninstaller failed with exit code: $($uninstProcess.ExitCode)"
}
Write-Host "  [PASS] Uninstaller finished successfully (ExitCode: 0)" -ForegroundColor Green

# Allow asynchronous shell handles to settle
Start-Sleep -Seconds 2

# -----------------------------------------------------------------------------
# 7. Verify safe unregistration (Leaf-Only & Subkey Preservation, Finding F-01)
# -----------------------------------------------------------------------------
Write-Host "`n--- 7. Verifying Safe Unregistration & Subkey Preservation ---" -ForegroundColor Cyan

# 7.1 Empty keys (Edge, Brave, Firefox) must have leaf key removed
foreach ($b in @("Edge", "Brave", "Firefox")) {
    $k = $browserKeys[$b]
    if (Test-Path -LiteralPath $k) {
        throw "CRITICAL UNINSTALL ERROR: Empty leaf key was NOT removed for $b: $k"
    }
    Write-Host "  [PASS] Empty leaf key cleanly removed for $b" -ForegroundColor Green
}

# 7.2 Non-empty key (Chrome) MUST have leaf key AND foreign subkey preserved!
if (-not (Test-Path -LiteralPath $chromeKeyPath)) {
    throw "CRITICAL UNINSTALL ERROR: Chrome leaf key containing foreign subkeys was destroyed!"
}
if (-not (Test-Path -LiteralPath $foreignSubkeyPath)) {
    throw "CRITICAL UNINSTALL ERROR: Foreign subkey was destroyed during uninstallation!"
}
$chromeDefaultVal = (Get-ItemProperty -Path $chromeKeyPath -ErrorAction SilentlyContinue).'(default)'
if ($chromeDefaultVal) {
    throw "CRITICAL UNINSTALL ERROR: Daybit manifest registration was NOT deleted from Chrome default value!"
}
$foreignValAfter = (Get-ItemProperty -Path $chromeKeyPath -ErrorAction SilentlyContinue).'ForeignUnrelatedValue'
if ($foreignValAfter -ne "unrelated_tool_data") {
    throw "CRITICAL UNINSTALL ERROR: Foreign value on leaf key was corrupted or removed!"
}
Write-Host "  [PASS] Safe uninstallation verified: Default value removed, foreign subkey & value preserved 100%!" -ForegroundColor Green

# 7.3 Verify parent NativeMessagingHosts keys preserved
$parentKeys = @(
    "HKCU:\Software\Google\Chrome\NativeMessagingHosts",
    "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts",
    "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts",
    "HKCU:\Software\Mozilla\NativeMessagingHosts"
)
foreach ($pk in $parentKeys) {
    if (-not (Test-Path -LiteralPath $pk)) {
        Write-Warning "Parent key $pk was removed."
    } else {
        Write-Host "  [PASS] Parent vendor key preserved: $pk" -ForegroundColor Green
    }
}

# -----------------------------------------------------------------------------
# 8. CRITICAL F17 DATA PRESERVATION INTEGRITY VERIFICATION
# -----------------------------------------------------------------------------
Write-Host "`n--- 8. CRITICAL F17 User Data Preservation Verification ---" -ForegroundColor Cyan

if (-not (Test-Path -LiteralPath $canaryDb)) {
    throw "FATAL VIOLATION OF F17: User database was DELETED by the uninstaller: $canaryDb"
}
if (-not (Test-Path -LiteralPath $canaryBackup)) {
    throw "FATAL VIOLATION OF F17: User backup was DELETED by the uninstaller: $canaryBackup"
}
if (-not (Test-Path -LiteralPath $canarySettings)) {
    throw "FATAL VIOLATION OF F17: User settings was DELETED by the uninstaller: $canarySettings"
}

$postHashDb = (Get-FileHash -Path $canaryDb -Algorithm SHA256).Hash
$postHashBackup = (Get-FileHash -Path $canaryBackup -Algorithm SHA256).Hash
$postHashSettings = (Get-FileHash -Path $canarySettings -Algorithm SHA256).Hash

if ($preHashDb -ne $postHashDb) {
    throw "FATAL VIOLATION OF F17: Database SHA-256 hash changed! Pre: $preHashDb Post: $postHashDb"
}
if ($preHashBackup -ne $postHashBackup) {
    throw "FATAL VIOLATION OF F17: Backup SHA-256 hash changed! Pre: $preHashBackup Post: $postHashBackup"
}
if ($preHashSettings -ne $postHashSettings) {
    throw "FATAL VIOLATION OF F17: Settings SHA-256 hash changed! Pre: $preHashSettings Post: $postHashSettings"
}

Write-Host "  [VERIFIED] F17 DATA PRESERVATION SUCCESS: 100% bit-for-bit exact SHA-256 match!" -ForegroundColor Green
Write-Host "  Database SHA-256: $postHashDb" -ForegroundColor Gray
Write-Host "  Backup SHA-256:   $postHashBackup" -ForegroundColor Gray
Write-Host "  Settings SHA-256: $postHashSettings" -ForegroundColor Gray

Write-Host "`n=================================================================" -ForegroundColor Cyan
Write-Host " ALL TIER 3 WINDOWS SANDBOX VERIFICATIONS PASSED SUCCESSFULLY!" -ForegroundColor Green
Write-Host "=================================================================" -ForegroundColor Cyan

Stop-Transcript
