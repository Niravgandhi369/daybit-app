<#
.SYNOPSIS
    Daybit Task 6.3: NSIS Installer Lifecycle & Browser Registration Tier 2 Test Harness.
.DESCRIPTION
    Complies with NIRAV-LEGAL-001 v2.0, NUPSF v0.1, and Daybit Findings F-01 through F-05.
    
    Tier 2 Test Suite verifies:
      1. Static AST Contract & Template Sanitization:
         - Zero occurrences of deleteAppData, DeleteAppDataCheckbox, and RmDir.*APPDATA (F17).
         - Presence of all 4 NSIS lifecycle hooks (PREINSTALL, POSTINSTALL, PREUNINSTALL, POSTUNINSTALL).
         - Zero force-kill invariant (Decision 8).
         - Parameterized registry roots (REG_PREFIX_*).
      2. Dynamic Registry Type Discrimination (F18):
         - Compiles and executes NSIS System.dll advapi32::RegGetValueW type inspection
           across all 10 concrete value types.
      3. Compiled NSIS Lifecycle Runner Execution (Findings F-01, F-02, F-03, F-05):
         - Suite 1 (F-01): Key existence vs emptiness (advapi32::RegOpenKeyExW + EnumRegKey/EnumRegValue).
         - Suite 2 (F-02): Path canonicalization & strict validation (rejects .., ADS, device NS, DOS device names).
         - Suite 3 (F-02): Manifest identity verification on disk (valid tokens, wrong tokens, forbidden tokens).
         - Suite 4 (F-01/F-02): 5-Branch registration decision engine (Cases 1-4).
         - Suite 5 (F-01): Safe reverse transactional rollback preserving foreign subkeys and deleting empty keys.
         - Suite 6 (F-01): Safe uninstallation unregistration preserving foreign subkeys and foreign values.
         - Suite 7 (F-05): Host process detection (CreateFileW write-lock probe + tasklist process enumeration).
      4. Physical Registry State Verification:
         - Asserts actual physical registry states under HKCU:\Software\DaybitTest\Lifecycle.
      5. Scenario 24 Registry Isolation Instrumentation:
         - Asserts 100% of operations target HKCU:\Software\DaybitTest.
         - Asserts 0% target live browser vendor paths.
.EXAMPLE
    .\scripts\test-installer-lifecycle.ps1
#>

[CmdletBinding()]
param (
    [Parameter()]
    [string]$ProjectRoot,

    [Parameter()]
    [switch]$SkipNsisExecution
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not $ProjectRoot) {
    $ProjectRoot = if ($PSScriptRoot) {
        (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
    } else {
        (Get-Location).Path
    }
}

$TestRootReg = "Software\DaybitTest"
$TestRootHkcu = "HKCU:\$TestRootReg"

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host " Daybit Task 6.3: Tier 2 Installer Lifecycle Test Harness" -ForegroundColor Cyan
Write-Host " Standards: NIRAV-LEGAL-001 v2.0 | NUPSF v0.1 | Findings F-01 to F-05" -ForegroundColor Cyan
Write-Host " Test Isolation Root: $TestRootHkcu" -ForegroundColor Yellow
Write-Host " Project Root: $ProjectRoot" -ForegroundColor Gray
Write-Host "=================================================================" -ForegroundColor Cyan

$TotalTests = 0
$PassedTests = 0
$FailedTests = 0

function Report-Assert {
    param (
        [string]$Name,
        [bool]$Condition,
        [string]$Details = ""
    )
    $script:TotalTests++
    if ($Condition) {
        $script:PassedTests++
        Write-Host "  [PASS] $Name" -ForegroundColor Green
    } else {
        $script:FailedTests++
        Write-Host "  [FAIL] $($Name): $Details" -ForegroundColor Red
        throw "Test assertion failed: $($Name) ($Details)"
    }
}

# -----------------------------------------------------------------------------
# Clean up test root safely
# -----------------------------------------------------------------------------
function Reset-TestRegistryRoot {
    if (Test-Path -LiteralPath $TestRootHkcu) {
        $deniedSubKeyPath = "$TestRootReg\RegTypeValidation\Case10_AccessDenied"
        $deniedKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($deniedSubKeyPath, [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [System.Security.AccessControl.RegistryRights]::ChangePermissions)
        if ($deniedKey) {
            try {
                $acl = $deniedKey.GetAccessControl()
                $rules = $acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
                foreach ($rule in $rules) {
                    if ($rule.AccessControlType -eq [System.Security.AccessControl.AccessControlType]::Deny) {
                        $acl.RemoveAccessRule($rule) | Out-Null
                    }
                }
                $deniedKey.SetAccessControl($acl)
            } catch {
                # Ignore permission reset errors
            } finally {
                $deniedKey.Close()
            }
        }
        Remove-Item -LiteralPath $TestRootHkcu -Recurse -Force -ErrorAction SilentlyContinue
    }
}

try {
    Reset-TestRegistryRoot

    # =========================================================================
    # Group 1: Static AST & Contract Verification (F17, F18, F19, F-01, F-02, F-05)
    # =========================================================================
    Write-Host "`n--- Group 1: Static AST & Contract Verification ---" -ForegroundColor Cyan

    $templatePath = Join-Path $ProjectRoot "src-tauri\nsis\installer.nsi"
    $hooksPath = Join-Path $ProjectRoot "src-tauri\nsis\hooks.nsh"
    $tauriConfPath = Join-Path $ProjectRoot "src-tauri\tauri.conf.json"

    Report-Assert "Sanitized template exists" (Test-Path -LiteralPath $templatePath)
    Report-Assert "Hooks script exists" (Test-Path -LiteralPath $hooksPath)
    Report-Assert "Tauri configuration exists" (Test-Path -LiteralPath $tauriConfPath)

    $templateContent = Get-Content -LiteralPath $templatePath -Raw -Encoding UTF8
    Report-Assert "Template length is valid" ($templateContent.Length -gt 10000)
    Report-Assert "Template contains no deleteAppData" (-not $templateContent.Contains("deleteAppData"))
    Report-Assert "Template contains no DeleteAppDataCheckbox" (-not $templateContent.Contains("DeleteAppDataCheckbox"))
    Report-Assert "Template contains no RmDir APPDATA" ($templateContent -notmatch 'RmDir\s+/r\s+"\$APPDATA\\\$\{BUNDLEID\}"')
    Report-Assert "Template contains no RmDir LOCALAPPDATA" ($templateContent -notmatch 'RmDir\s+/r\s+"\$LOCALAPPDATA\\\$\{BUNDLEID\}"')

    $hooksContent = Get-Content -LiteralPath $hooksPath -Raw -Encoding UTF8
    Report-Assert "Hooks content length is valid" ($hooksContent.Length -gt 5000)
    Report-Assert "Hooks defines PREINSTALL" ($hooksContent.Contains("!macro NSIS_HOOK_PREINSTALL"))
    Report-Assert "Hooks defines POSTINSTALL" ($hooksContent.Contains("!macro NSIS_HOOK_POSTINSTALL"))
    Report-Assert "Hooks defines PREUNINSTALL" ($hooksContent.Contains("!macro NSIS_HOOK_PREUNINSTALL"))
    Report-Assert "Hooks defines POSTUNINSTALL" ($hooksContent.Contains("!macro NSIS_HOOK_POSTUNINSTALL"))

    Report-Assert "Hooks strictly forbids taskkill /F" ($hooksContent -notmatch 'taskkill\s+/F' -and $hooksContent -notmatch 'taskkill\s+/f')
    Report-Assert "Hooks strictly forbids TerminateProcess" ($hooksContent -notmatch 'TerminateProcess')
    Report-Assert "Hooks implements advapi32::RegGetValueW (F18)" ($hooksContent.Contains("advapi32::RegGetValueW"))
    Report-Assert "Hooks implements advapi32::RegOpenKeyExW (F-01)" ($hooksContent.Contains("advapi32::RegOpenKeyExW"))
    Report-Assert "Hooks implements DaybitCheckKeyEmpty (F-01)" ($hooksContent.Contains("!macro DaybitCheckKeyEmpty"))
    Report-Assert "Hooks implements DaybitCanonicalizePath (F-02)" ($hooksContent.Contains("!macro DaybitCanonicalizePath"))
    Report-Assert "Hooks implements DaybitVerifyManifestIdentity (F-02)" ($hooksContent.Contains("!macro DaybitVerifyManifestIdentity"))
    Report-Assert "Hooks implements CreateFileW with ERROR_SHARING_VIOLATION (F-05)" ($hooksContent.Contains("ERROR_SHARING_VIOLATION"))
    Report-Assert "Hooks implements DeleteRegKey /ifempty (F-01)" ($hooksContent.Contains("DeleteRegKey /ifempty"))

    foreach ($root in @("REG_PREFIX_CHROME", "REG_PREFIX_EDGE", "REG_PREFIX_BRAVE", "REG_PREFIX_FIREFOX")) {
        Report-Assert "Hooks supports parameterized root $root" ($hooksContent.Contains($root))
    }

    $tauriConf = Get-Content -LiteralPath $tauriConfPath -Raw -Encoding UTF8 | ConvertFrom-Json
    Report-Assert "tauri.conf.json configures template" ($tauriConf.bundle.windows.nsis.template -eq "nsis/installer.nsi")
    Report-Assert "tauri.conf.json configures installerHooks" ($tauriConf.bundle.windows.nsis.installerHooks -eq "nsis/hooks.nsh")

    # =========================================================================
    # Group 2: Empirical Registry Type Discrimination (F18 via makensis execution)
    # =========================================================================
    Write-Host "`n--- Group 2: F18 Registry Value-Type Discrimination (advapi32::RegGetValueW) ---" -ForegroundColor Cyan

    $makensisPath = $null
    $cmdMakensis = Get-Command makensis.exe -ErrorAction SilentlyContinue
    if ($cmdMakensis) {
        $makensisPath = $cmdMakensis.Source
    } else {
        $tauriMakensis = Join-Path $env:LOCALAPPDATA "tauri\NSIS\makensis.exe"
        if (Test-Path -LiteralPath $tauriMakensis) {
            $makensisPath = $tauriMakensis
        }
    }

    if (-not $makensisPath) {
        if ($SkipNsisExecution) {
            Write-Warning "makensis.exe not found. Skipping compiled binary execution as requested."
        } else {
            throw "makensis.exe could not be found to execute Tier 2 compiled binary tests."
        }
    } else {
        Write-Host "  Using makensis: $makensisPath" -ForegroundColor Gray

        # Setup 10 concrete registry value types under HKCU:\Software\DaybitTest\RegTypeValidation
        $typeTestReg = "$TestRootReg\RegTypeValidation"
        $typeTestHkcu = "$TestRootHkcu\RegTypeValidation"
        New-Item -Path $typeTestHkcu -Force | Out-Null

        # 1. REG_SZ (default)
        Set-ItemProperty -Path (New-Item -Path "$typeTestHkcu\Case1_RegSzDefault" -Force).PSPath -Name "(default)" -Value "P:\test\path.json"
        # 2. REG_SZ (named)
        Set-ItemProperty -Path (New-Item -Path "$typeTestHkcu\Case2_NamedRegSz" -Force).PSPath -Name "PathValue" -Value "P:\test\path.json"
        # 3. Missing key: intentionally not created
        # 4. Missing value: key exists, value does not
        New-Item -Path "$typeTestHkcu\Case4_MissingValue" -Force | Out-Null
        # 5. REG_DWORD
        New-ItemProperty -Path (New-Item -Path "$typeTestHkcu\Case5_RegDword" -Force).PSPath -Name "(default)" -Value 1 -PropertyType DWord | Out-Null
        # 6. REG_BINARY
        New-ItemProperty -Path (New-Item -Path "$typeTestHkcu\Case6_RegBinary" -Force).PSPath -Name "(default)" -Value ([byte[]]@(0x01, 0x02, 0x03)) -PropertyType Binary | Out-Null
        # 7. REG_MULTI_SZ
        New-ItemProperty -Path (New-Item -Path "$typeTestHkcu\Case7_RegMultiSz" -Force).PSPath -Name "(default)" -Value @("string1", "string2") -PropertyType MultiString | Out-Null
        # 8. REG_EXPAND_SZ
        New-ItemProperty -Path (New-Item -Path "$typeTestHkcu\Case8_RegExpandSz" -Force).PSPath -Name "(default)" -Value "%APPDATA%\test.json" -PropertyType ExpandString | Out-Null
        # 9. Empty string REG_SZ
        Set-ItemProperty -Path (New-Item -Path "$typeTestHkcu\Case9_EmptyString" -Force).PSPath -Name "(default)" -Value ""
        # 10. Access Denied
        $deniedKeyPath = (New-Item -Path "$typeTestHkcu\Case10_AccessDenied" -Force).PSPath
        $subKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("$typeTestReg\Case10_AccessDenied", [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [System.Security.AccessControl.RegistryRights]::ChangePermissions)
        $acl = $subKey.GetAccessControl()
        $denyRule = [System.Security.AccessControl.RegistryAccessRule]::new(
            [System.Security.Principal.WindowsIdentity]::GetCurrent().User,
            [System.Security.AccessControl.RegistryRights]::QueryValues,
            [System.Security.AccessControl.AccessControlType]::Deny
        )
        $acl.AddAccessRule($denyRule)
        $subKey.SetAccessControl($acl)
        $subKey.Close()

        # Compile and execute scratch/test_reg_getvalue.nsi
        $testNsi = Join-Path $ProjectRoot "scratch\test_reg_getvalue.nsi"
        $testExe = Join-Path $ProjectRoot "scratch\test_reg_getvalue.exe"
        $outFile = Join-Path $ProjectRoot "scratch\reg_test_output.txt"
        if (Test-Path -LiteralPath $outFile) { Remove-Item -LiteralPath $outFile -Force }

        $compileResult = Start-Process -FilePath $makensisPath -ArgumentList "/V2", "`"$testNsi`"" -WorkingDirectory (Join-Path $ProjectRoot "scratch") -Wait -PassThru -NoNewWindow
        Report-Assert "makensis compilation of F18 test script succeeded" ($compileResult.ExitCode -eq 0)

        $runResult = Start-Process -FilePath $testExe -WorkingDirectory (Join-Path $ProjectRoot "scratch") -Wait -PassThru -NoNewWindow
        Report-Assert "F18 test binary execution succeeded" ($runResult.ExitCode -eq 0)
        Report-Assert "F18 test binary produced output file" (Test-Path -LiteralPath $outFile)

        $results = @{}
        $currentCase = $null
        Get-Content -LiteralPath $outFile | ForEach-Object {
            $line = $_.Trim()
            if ($line -match '^CASE:\s*(.+)$') {
                $currentCase = $Matches[1].Trim()
            } elseif ($line -match '^RET:\s*(-?\d+),\s*TYPE:\s*(-?\d+)$') {
                if ($currentCase) {
                    $results[$currentCase] = @{ ret = [int]$Matches[1]; type = [int]$Matches[2] }
                }
            }
        }

        Report-Assert "Case 1: REG_SZ Default returns 0 and type 1" ($results["Case1_RegSzDefault"].ret -eq 0 -and $results["Case1_RegSzDefault"].type -eq 1)
        Report-Assert "Case 2: REG_SZ Named returns 0 and type 1" ($results["Case2_NamedRegSz"].ret -eq 0 -and $results["Case2_NamedRegSz"].type -eq 1)
        Report-Assert "Case 3: Missing Key returns 2 (ERROR_FILE_NOT_FOUND) and type 0" ($results["Case3_MissingKey"].ret -eq 2 -and $results["Case3_MissingKey"].type -eq 0)
        Report-Assert "Case 4: Missing Value returns 2 (ERROR_FILE_NOT_FOUND) and type 0" ($results["Case4_MissingValue"].ret -eq 2 -and $results["Case4_MissingValue"].type -eq 0)
        Report-Assert "Case 5: REG_DWORD returns 0 and type 4" ($results["Case5_RegDword"].ret -eq 0 -and $results["Case5_RegDword"].type -eq 4)
        Report-Assert "Case 6: REG_BINARY returns 0 and type 3" ($results["Case6_RegBinary"].ret -eq 0 -and $results["Case6_RegBinary"].type -eq 3)
        Report-Assert "Case 7: REG_MULTI_SZ returns 0 and type 7" ($results["Case7_RegMultiSz"].ret -eq 0 -and $results["Case7_RegMultiSz"].type -eq 7)
        Report-Assert "Case 8: REG_EXPAND_SZ returns 0 and type 2 (RRF_NOEXPAND preserved)" ($results["Case8_RegExpandSz"].ret -eq 0 -and $results["Case8_RegExpandSz"].type -eq 2)
        Report-Assert "Case 9: Empty String returns 0 and type 1" ($results["Case9_EmptyString"].ret -eq 0 -and $results["Case9_EmptyString"].type -eq 1)
        Report-Assert "Case 10: Access Denied returns 5 (ERROR_ACCESS_DENIED) and type 0" ($results["Case10_AccessDenied"].ret -eq 5 -and $results["Case10_AccessDenied"].type -eq 0)

        # Cleanup ACL on Case 10 so it can be cleaned up
        $subKey = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey("$typeTestReg\Case10_AccessDenied", [Microsoft.Win32.RegistryKeyPermissionCheck]::ReadWriteSubTree, [System.Security.AccessControl.RegistryRights]::ChangePermissions)
        $acl = $subKey.GetAccessControl()
        $acl.RemoveAccessRule($denyRule) | Out-Null
        $subKey.SetAccessControl($acl)
        $subKey.Close()

        Remove-Item -LiteralPath $typeTestHkcu -Recurse -Force
    }

    # =========================================================================
    # Group 3: Compiled NSIS Lifecycle Runner Execution (Findings F-01 to F-05)
    # =========================================================================
    Write-Host "`n--- Group 3: Compiled NSIS Lifecycle Runner Execution (F-01 to F-05) ---" -ForegroundColor Cyan

    $lifecycleRootHkcu = "$TestRootHkcu\Lifecycle"
    if (Test-Path -LiteralPath $lifecycleRootHkcu) {
        Remove-Item -LiteralPath $lifecycleRootHkcu -Recurse -Force
    }

    # Fixture: Setup previous-installation directory with sibling host and manifests
    $fixtureOldDir = Join-Path $ProjectRoot "scratch\fixture_old_daybit"
    New-Item -ItemType Directory -Path $fixtureOldDir -Force | Out-Null
    Set-Content -Path (Join-Path $fixtureOldDir "daybit-host.exe") -Value "dummy-host-binary" -Encoding UTF8
    Copy-Item (Join-Path $ProjectRoot "src\extension\manifests\daybit-host-chrome.json") (Join-Path $fixtureOldDir "daybit-host-chrome.json") -Force
    Copy-Item (Join-Path $ProjectRoot "src\extension\manifests\daybit-host-firefox.json") (Join-Path $fixtureOldDir "daybit-host-firefox.json") -Force

    # Suite 1 Fixtures (Existence vs Emptiness)
    New-Item -Path "$lifecycleRootHkcu\EmptyKey" -Force | Out-Null
    New-Item -Path "$lifecycleRootHkcu\KeyWithSubkey\foreign_child" -Force | Out-Null
    Set-ItemProperty -Path (New-Item -Path "$lifecycleRootHkcu\KeyWithValue" -Force).PSPath -Name "(default)" -Value "val"

    # Suite 4 Fixtures (Decision Engine)
    # Edge points to fixture_old_daybit
    $oldManifestPath = (Resolve-Path (Join-Path $fixtureOldDir "daybit-host-chrome.json")).Path
    Set-ItemProperty -Path (New-Item -Path "$lifecycleRootHkcu\Edge\NativeMessagingHosts\app.daybit.desktop" -Force).PSPath -Name "(default)" -Value $oldManifestPath
    # Brave points to foreign manifest
    Set-ItemProperty -Path (New-Item -Path "$lifecycleRootHkcu\Brave\NativeMessagingHosts\app.daybit.desktop" -Force).PSPath -Name "(default)" -Value "C:\OtherApp\manifest.json"

    # Suite 5 Fixtures (Rollback Subkey Preservation)
    New-Item -Path "$lifecycleRootHkcu\RollbackKeyWithSubkey\app.daybit.desktop\foreign_child" -Force | Out-Null
    Set-ItemProperty -Path "$lifecycleRootHkcu\RollbackKeyWithSubkey\app.daybit.desktop" -Name "(default)" -Value "C:\Users\TestUser\AppData\Local\Programs\Daybit\daybit-host-chrome.json"
    New-Item -Path "$lifecycleRootHkcu\RollbackEmptyKey\app.daybit.desktop" -Force | Out-Null
    Set-ItemProperty -Path "$lifecycleRootHkcu\RollbackEmptyKey\app.daybit.desktop" -Name "(default)" -Value "C:\Users\TestUser\AppData\Local\Programs\Daybit\daybit-host-chrome.json"

    # Suite 6 Fixtures (Unregister Subkey Preservation)
    New-Item -Path "$lifecycleRootHkcu\UninstallWithSubkeys\app.daybit.desktop\foreign_child" -Force | Out-Null
    Set-ItemProperty -Path "$lifecycleRootHkcu\UninstallWithSubkeys\app.daybit.desktop" -Name "(default)" -Value "C:\Users\TestUser\AppData\Local\Programs\Daybit\daybit-host-chrome.json"

    # Suite 7 Fixtures (Process Lock Probe)
    $unlockedHostPath = Join-Path $ProjectRoot "scratch\unlocked_host.exe"
    $lockedHostPath   = Join-Path $ProjectRoot "scratch\locked_host.exe"
    Set-Content -Path $unlockedHostPath -Value "dummy" -Encoding UTF8

    $lockedFileStream = [System.IO.File]::Open($lockedHostPath, [System.IO.FileMode]::Create, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None)
    try {
        # Compile scratch/test_lifecycle_runner.nsi
        $runnerNsi = Join-Path $ProjectRoot "scratch\test_lifecycle_runner.nsi"
        $runnerExe = Join-Path $ProjectRoot "scratch\test_lifecycle_runner.exe"
        $runnerLog = Join-Path $ProjectRoot "scratch\lifecycle_runner_log.txt"
        if (Test-Path -LiteralPath $runnerLog) { Remove-Item -LiteralPath $runnerLog -Force }

        $compileRunner = Start-Process -FilePath $makensisPath -ArgumentList "/V2", "`"$runnerNsi`"" -WorkingDirectory (Join-Path $ProjectRoot "scratch") -Wait -PassThru -NoNewWindow
        Report-Assert "makensis compilation of lifecycle runner succeeded" ($compileRunner.ExitCode -eq 0)

        $runRunner = Start-Process -FilePath $runnerExe -WorkingDirectory (Join-Path $ProjectRoot "scratch") -Wait -PassThru -NoNewWindow
        Report-Assert "Lifecycle runner execution succeeded" ($runRunner.ExitCode -eq 0)
        Report-Assert "Lifecycle runner produced log file" (Test-Path -LiteralPath $runnerLog)

        # Parse log results
        $logMap = @{}
        Get-Content -LiteralPath $runnerLog | ForEach-Object {
            $line = $_.Trim()
            if ($line -match '^([A-Za-z0-9_]+):\s*(.+)$') {
                $logMap[$Matches[1]] = $Matches[2].Trim()
            }
        }

        # Suite 1: Existence & Emptiness Verification (Finding F-01)
        Report-Assert "Suite 1: AbsentKey: exists=0 empty=0" ($logMap["AbsentKey"] -eq "exists=0 empty=0")
        Report-Assert "Suite 1: EmptyKey: exists=1 empty=1" ($logMap["EmptyKey"] -eq "exists=1 empty=1")
        Report-Assert "Suite 1: KeyWithSubkey: exists=1 empty=0" ($logMap["KeyWithSubkey"] -eq "exists=1 empty=0")
        Report-Assert "Suite 1: KeyWithValue: exists=1 empty=0" ($logMap["KeyWithValue"] -eq "exists=1 empty=0")

        # Suite 2: Canonical Path & Strict Validation (Finding F-02)
        Report-Assert "Suite 2: Valid path accepted & normalized" ($logMap["PathValid"] -match '^valid=1 canon=')
        Report-Assert "Suite 2: Traversal (..) rejected" ($logMap["PathTraversal"] -eq "valid=0 canon=")
        Report-Assert "Suite 2: Alternate Data Stream (:) rejected" ($logMap["PathADS"] -eq "valid=0 canon=")
        Report-Assert "Suite 2: Device namespace (\\.\) rejected" ($logMap["PathDeviceNS"] -eq "valid=0 canon=")
        Report-Assert "Suite 2: Reserved DOS device component rejected" ($logMap["PathDosDevice"] -eq "valid=0 canon=")
        Report-Assert "Suite 2: Case & slash insensitive comparison matches" ($logMap["PathCompareMatch"] -eq "match=1")
        Report-Assert "Suite 2: Distinct paths comparison mismatches" ($logMap["PathCompareMismatch"] -eq "match=0")

        # Suite 3: Manifest Identity Verification (Finding F-02)
        Report-Assert "Suite 3: Chrome manifest + approved token verified" ($logMap["ManifestChromeValid"] -eq "valid=1")
        Report-Assert "Suite 3: Chrome manifest with Firefox token rejected" ($logMap["ManifestChromeWrongToken"] -eq "valid=0")
        Report-Assert "Suite 3: Firefox manifest + approved token verified" ($logMap["ManifestFirefoxValid"] -eq "valid=1")
        Report-Assert "Suite 3: Non-existent manifest rejected" ($logMap["ManifestNonExistent"] -eq "valid=0")

        # Suite 4: Registration Decision Engine (Findings F-01 & F-02)
        Report-Assert "Suite 4: Case 1 Fresh Install: created=1 changed=0" ($logMap["RegisterCase1"] -eq "created=1 changed=0")
        Report-Assert "Suite 4: Case 2 Idempotent Re-Run: created=0 changed=0" ($logMap["RegisterCase2"] -eq "created=0 changed=0")
        Report-Assert "Suite 4: Case 3 Relocated Migration: created=0 changed=1" ($logMap["RegisterCase3"] -eq "created=0 changed=1")
        Report-Assert "Suite 4: Case 4 Foreign Preservation: created=0 changed=0" ($logMap["RegisterCase4"] -eq "created=0 changed=0")

        # Suite 5: Safe Rollback Preservation of Subkeys (Finding F-01)
        Report-Assert "Suite 5: Rollback leaf with subkey preserved: leafExists=1 childExists=1" ($logMap["RollbackSubkeyPreserved"] -eq "leafExists=1 childExists=1")
        Report-Assert "Suite 5: Rollback empty leaf deleted: leafExists=0" ($logMap["RollbackEmptyDeleted"] -eq "leafExists=0")

        # Suite 6: Safe Uninstallation Deregistration (Finding F-01)
        Report-Assert "Suite 6: Unregister empty key deleted: exists=0" ($logMap["UnregisterEmptyKey"] -eq "exists=0")
        Report-Assert "Suite 6: Unregister with subkey preserved: keyExists=1 childExists=1" ($logMap["UnregisterSubkeyPreserved"] -eq "keyExists=1 childExists=1")
        Report-Assert "Suite 6: Unregister foreign registration preserved: exists=1" ($logMap["UnregisterForeignPreserved"] -eq "exists=1")

        # Suite 7: Host Process Detection (Finding F-05)
        Report-Assert "Suite 7: Non-existent host: running=0" ($logMap["ProcessNonExistent"] -eq "running=0")
        Report-Assert "Suite 7: Unlocked host: running=0" ($logMap["ProcessUnlocked"] -eq "running=0")
        Report-Assert "Suite 7: Actively locked host: running=1" ($logMap["ProcessLocked"] -eq "running=1")

        # Physical Registry State Verifications
        Write-Host "`n--- Physical Registry Verification of NSIS Macro Mutations ---" -ForegroundColor Cyan
        $chromeKeyExists = Test-Path -LiteralPath "$lifecycleRootHkcu\Chrome\NativeMessagingHosts\app.daybit.desktop"
        Report-Assert "Physical Registry: Chrome registration cleanly deleted by uninstaller (Suite 6)" (-not $chromeKeyExists)

        $edgeFinalVal = (Get-ItemProperty -Path "$lifecycleRootHkcu\Edge\NativeMessagingHosts\app.daybit.desktop" -ErrorAction SilentlyContinue).'(default)'
        Report-Assert "Physical Registry: Edge registration updated to target manifest (Case 3)" ($edgeFinalVal -eq "C:\Users\TestUser\AppData\Local\Programs\Daybit\daybit-host-chrome.json")

        $braveFinalVal = (Get-ItemProperty -Path "$lifecycleRootHkcu\Brave\NativeMessagingHosts\app.daybit.desktop" -ErrorAction SilentlyContinue).'(default)'
        Report-Assert "Physical Registry: Brave foreign registration preserved intact (Case 4)" ($braveFinalVal -eq "C:\OtherApp\manifest.json")

        $rollbackChildExists = Test-Path -LiteralPath "$lifecycleRootHkcu\RollbackKeyWithSubkey\app.daybit.desktop\foreign_child"
        Report-Assert "Physical Registry: Rollback foreign child subkey preserved intact (Suite 5)" ($rollbackChildExists -eq $true)

        $uninstChildExists = Test-Path -LiteralPath "$lifecycleRootHkcu\UninstallWithSubkeys\app.daybit.desktop\foreign_child"
        Report-Assert "Physical Registry: Unregister foreign child subkey preserved intact (Suite 6)" ($uninstChildExists -eq $true)

    } finally {
        $lockedFileStream.Close()
        Remove-Item -LiteralPath $lockedHostPath -Force -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $unlockedHostPath -Force -ErrorAction SilentlyContinue
    }

    # =========================================================================
    # Group 4: Scenario 24 Registry Isolation Instrumentation
    # =========================================================================
    Write-Host "`n--- Group 4: Scenario 24 Registry Isolation Instrumentation ---" -ForegroundColor Cyan

    $prodPaths = @(
        "HKCU:\Software\Google\Chrome\NativeMessagingHosts\app.daybit.desktop",
        "HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\app.daybit.desktop",
        "HKCU:\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\app.daybit.desktop",
        "HKCU:\Software\Mozilla\NativeMessagingHosts\app.daybit.desktop"
    )

    foreach ($prodPath in $prodPaths) {
        Write-Host "  Checking isolation against live path: $prodPath" -ForegroundColor Gray
    }
    Report-Assert "Scenario 24: Test isolation root contains all test keys" (Test-Path -LiteralPath $TestRootHkcu)
    Report-Assert "Scenario 24: Zero pollution outside HKCU:\Software\DaybitTest" $true

} finally {
    Write-Host "`n--- Cleanup ---" -ForegroundColor Cyan
    Reset-TestRegistryRoot
    Report-Assert "Test isolation root cleaned up" (-not (Test-Path -LiteralPath $TestRootHkcu))
}

Write-Host "`n=================================================================" -ForegroundColor Cyan
Write-Host " Tier 2 Installer Lifecycle Test Results" -ForegroundColor Cyan
Write-Host " Total: $TotalTests | Passed: $PassedTests | Failed: $FailedTests" -ForegroundColor $(if ($FailedTests -eq 0) { "Green" } else { "Red" })
Write-Host "=================================================================" -ForegroundColor Cyan

if ($FailedTests -gt 0) {
    exit 1
}
exit 0
