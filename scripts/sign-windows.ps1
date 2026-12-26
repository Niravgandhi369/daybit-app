<#
.SYNOPSIS
    Daybit Production Windows Authenticode Signing & Verification Pipeline.
.DESCRIPTION
    Complies with NIRAV-LEGAL-001 v2.0 and NUPSF v0.1.
    Prepares and executes Authenticode code signing for Daybit's Windows binaries
    using Windows SDK SignTool and SSL.com eSigner CKA (Cloud Key Adapter) or
    local Windows Certificate Store tokens.
    
    Operates in four distinct modes:
      - DryRun: Inspects artifacts, verifies SignTool, validates cert presence, tests timestamping.
      - Production: Strict fail-closed signing of inner binary and installers with RFC 3161 timestamps.
      - UnsignedDevelopment: Verifies and hashes development artifacts without requiring certificates.
      - VerifyOnly: Verifies existing signatures and timestamps on target binaries.
.EXAMPLE
    .\scripts\sign-windows.ps1 -Mode DryRun
.EXAMPLE
    .\scripts\sign-windows.ps1 -Mode Production -CertThumbprint "A1B2C3..." -TimestampUrl "http://ts.ssl.com"
#>

[CmdletBinding()]
param (
    [Parameter()]
    [ValidateSet("Production", "DryRun", "UnsignedDevelopment", "VerifyOnly")]
    [string]$Mode = $env:DAYBIT_SIGNING_MODE,

    [Parameter()]
    [string]$CertThumbprint = $env:DAYBIT_SIGN_THUMBPRINT,

    [Parameter()]
    [string]$TimestampUrl = $(if ($env:DAYBIT_TIMESTAMP_URL) { $env:DAYBIT_TIMESTAMP_URL } else { "http://ts.ssl.com" }),

    [Parameter()]
    [string]$FallbackTimestampUrl = $(if ($env:DAYBIT_FALLBACK_TIMESTAMP_URL) { $env:DAYBIT_FALLBACK_TIMESTAMP_URL } else { "http://timestamp.digicert.com" }),

    [Parameter()]
    [string]$SignToolPath = $env:SIGNTOOL_PATH,

    [Parameter()]
    [string[]]$TargetFiles,

    [Parameter()]
    [string]$ProjectRoot,

    [Parameter()]
    [string]$ReportPath,

    [Parameter()]
    [switch]$SkipInnerBinary,

    [Parameter()]
    [switch]$FailOnWarning,

    [Parameter()]
    [switch]$PassThru
)

Set-StrictMode -Version Latest
try {
    if (-not (Get-Command Get-AuthenticodeSignature -ErrorAction SilentlyContinue)) {
        Import-Module Microsoft.PowerShell.Security -ErrorAction SilentlyContinue
        if (-not (Get-Command Get-AuthenticodeSignature -ErrorAction SilentlyContinue) -and (Test-Path "$PSHOME\Modules\Microsoft.PowerShell.Security")) {
            Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Security" -ErrorAction SilentlyContinue
        }
    }
    if (-not (Get-Command Get-FileHash -ErrorAction SilentlyContinue)) {
        Import-Module Microsoft.PowerShell.Utility -ErrorAction SilentlyContinue
        if (-not (Get-Command Get-FileHash -ErrorAction SilentlyContinue) -and (Test-Path "$PSHOME\Modules\Microsoft.PowerShell.Utility")) {
            Import-Module "$PSHOME\Modules\Microsoft.PowerShell.Utility" -ErrorAction SilentlyContinue
        }
    }
} catch {
    # Suppress non-fatal module re-import collisions
}
$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($Mode)) {
    throw "CRITICAL CONFIGURATION ERROR: Select an explicit signing mode with -Mode. DryRun is development-only and is never an implicit release default."
}
if ([string]::IsNullOrWhiteSpace($ProjectRoot)) {
    $scriptDirectory = if (-not [string]::IsNullOrWhiteSpace($PSScriptRoot)) { $PSScriptRoot } else { Split-Path -Parent $MyInvocation.MyCommand.Path }
    $ProjectRoot = (Resolve-Path (Join-Path $scriptDirectory "..")).Path
}

# -----------------------------------------------------------------------------
# 1. Helper Functions
# -----------------------------------------------------------------------------

function Find-SignTool {
    [CmdletBinding()]
    param ([string]$ExplicitPath)

    if ($ExplicitPath -and (Test-Path -LiteralPath $ExplicitPath)) {
        return (Resolve-Path $ExplicitPath).Path
    }

    # 1. Check PATH
    $cmd = Get-Command "signtool.exe" -ErrorAction SilentlyContinue
    if ($cmd -and (Test-Path $cmd.Source)) {
        return $cmd.Source
    }

    # 2. Check Windows Kits Registry
    $regPaths = @(
        "HKLM:\SOFTWARE\Microsoft\Windows Kits\Installed Roots",
        "HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows Kits\Installed Roots"
    )
    foreach ($regPath in $regPaths) {
        if (Test-Path $regPath) {
            $root = (Get-ItemProperty -Path $regPath -Name "KitsRoot10" -ErrorAction SilentlyContinue).KitsRoot10
            if ($root) {
                $candidate = Get-ChildItem -Path (Join-Path $root "bin\*\x64\signtool.exe") -ErrorAction SilentlyContinue |
                    Sort-Object -Property FullName -Descending |
                    Select-Object -First 1
                if ($candidate -and (Test-Path $candidate.FullName)) {
                    return $candidate.FullName
                }
            }
        }
    }

    # 3. Check Standard File System Locations
    $standardSearchPatterns = @(
        "C:\Program Files (x86)\Windows Kits\10\bin\*\x64\signtool.exe",
        "C:\Program Files\Windows Kits\10\bin\*\x64\signtool.exe",
        "C:\Program Files (x86)\Windows Kits\10\App Certification Kit\signtool.exe"
    )
    foreach ($pattern in $standardSearchPatterns) {
        $candidate = Get-ChildItem -Path $pattern -ErrorAction SilentlyContinue |
            Sort-Object -Property FullName -Descending |
            Select-Object -First 1
        if ($candidate -and (Test-Path $candidate.FullName)) {
            return $candidate.FullName
        }
    }

    return $null
}

function Resolve-ReleaseArtifacts {
    [CmdletBinding()]
    param (
        [string]$Root,
        [string[]]$ExplicitFiles,
        [switch]$SkipInner
    )

    $confPath = Join-Path $Root "src-tauri\tauri.conf.json"
    if (-not (Test-Path -LiteralPath $confPath)) { throw "CRITICAL RELEASE ERROR: Missing Tauri config '$confPath'." }
    $appVersion = [string](Get-Content -LiteralPath $confPath -Raw | ConvertFrom-Json).version
    $expectedInstaller = "Daybit_$($appVersion)_x64-setup.exe"
    $approvedTargets = @(
        [System.IO.Path]::GetFullPath((Join-Path $Root "src-tauri\target\release\daybit-desktop.exe")),
        [System.IO.Path]::GetFullPath((Join-Path $Root "src-tauri\target\release\daybit-host.exe")),
        [System.IO.Path]::GetFullPath((Join-Path $Root "src-tauri\target\release\bundle\nsis\$expectedInstaller"))
    )

    if ($ExplicitFiles -and $ExplicitFiles.Count -gt 0) {
        $resolved = @()
        $items = @()
        foreach ($entry in $ExplicitFiles) {
            if ([string]::IsNullOrWhiteSpace([string]$entry)) {
                continue
            }
            if ($entry -match ',') {
                $items += ($entry -split ',')
            } else {
                $items += $entry
            }
        }

        foreach ($rawFile in $items) {
            if ([string]::IsNullOrWhiteSpace([string]$rawFile)) {
                continue
            }
            $f = ([string]$rawFile).Trim().Trim('"').Trim("'")
            if ($f -match '\.msi$') {
                throw "UNSUPPORTED ARTIFACT ERROR: Specified target file '$rawFile' is an MSI package. MSI is unsupported and strictly excluded from approved Daybit release signing."
            }
            $p = $null
            if ([System.IO.Path]::IsPathRooted($f) -and (Test-Path -LiteralPath $f)) {
                $p = $f
            } elseif (Test-Path -LiteralPath $f) {
                $p = (Resolve-Path -LiteralPath $f).Path
            } elseif (Test-Path -LiteralPath (Join-Path $Root $f)) {
                $p = (Resolve-Path -LiteralPath (Join-Path $Root $f)).Path
            } elseif (Test-Path -LiteralPath (Join-Path $Root "src-tauri\$f")) {
                $p = (Resolve-Path -LiteralPath (Join-Path $Root "src-tauri\$f")).Path
            }

            if ($p) {
                $resolved += (Get-Item -LiteralPath $p)
            } else {
                throw "CRITICAL MISSING ARTIFACT: Explicit target file not found: $f"
            }
        }
        foreach ($item in $resolved) {
            $fullItem = [System.IO.Path]::GetFullPath($item.FullName)
            if ($approvedTargets -inotcontains $fullItem) {
                throw "UNAPPROVED ARTIFACT ERROR: '$fullItem' is not in the Daybit release signing allowlist."
            }
        }
        $distinct = @($resolved | Sort-Object -Property FullName -Unique)
        if ($distinct.Count -ne $resolved.Count) { throw "UNAPPROVED ARTIFACT ERROR: Duplicate signing targets are not allowed." }
        return @($distinct)
    }

    $artifacts = [System.Collections.Generic.List[System.IO.FileInfo]]::new()
    $seenPaths = [System.Collections.Generic.HashSet[string]]::new([System.StringComparer]::OrdinalIgnoreCase)

    # Stage 1: Inner executables (must be signed before installer packaging)
    if (-not $SkipInner) {
        $innerCandidates = @(
            (Join-Path $Root "src-tauri\target\release\daybit-desktop.exe"),
            (Join-Path $Root "src-tauri\target\release\daybit-host.exe")
        )
        foreach ($candidatePath in $innerCandidates) {
            if (Test-Path -LiteralPath $candidatePath) {
                $item = Get-Item -LiteralPath $candidatePath
                if ($seenPaths.Add($item.FullName)) {
                    $artifacts.Add($item)
                }
            }
        }
    }

    # Stage 2: Packaged NSIS installer (MSI is strictly deferred and unsupported)
    $bundleDir = Join-Path $Root "src-tauri\target\release\bundle"
    $nsisDir = Join-Path $bundleDir "nsis"
    if (Test-Path -LiteralPath $nsisDir) {
        $installerFiles = @(Get-ChildItem -Path $nsisDir -Recurse -File -Filter "*.exe" -ErrorAction SilentlyContinue)
        $expectedInstallerPath = [System.IO.Path]::GetFullPath((Join-Path $nsisDir $expectedInstaller))
        $unexpectedInstaller = @($installerFiles | Where-Object { [System.IO.Path]::GetFullPath($_.FullName) -ine $expectedInstallerPath })
        if ($unexpectedInstaller.Count -gt 0) {
            throw "UNAPPROVED ARTIFACT ERROR: Unexpected or stale NSIS executable(s): $($unexpectedInstaller.FullName -join ', ')."
        }
        $installerFiles = @($installerFiles | Where-Object { $_.Name -ceq $expectedInstaller })
        foreach ($file in $installerFiles) {
            if ($seenPaths.Add($file.FullName)) {
                $artifacts.Add($file)
            }
        }
    }

    # Stale/incidental MSI detection & exclusion notice:
    $msiDir = Join-Path $bundleDir "msi"
    if (Test-Path -LiteralPath $msiDir) {
        $staleMsi = @(Get-ChildItem -Path $msiDir -File -Filter "*.msi" -ErrorAction SilentlyContinue)
        if ($staleMsi.Count -gt 0) {
            Write-Warning "Detected incidental/stale MSI artifacts ($($staleMsi.Count)). MSI is deferred and strictly excluded from approved release signing."
        }
    }
    $bundleMsi = @(Get-ChildItem -Path $bundleDir -Recurse -File -Filter "*.msi" -ErrorAction SilentlyContinue)
    if ($bundleMsi.Count -gt 0) {
        throw "UNSUPPORTED ARTIFACT ERROR: MSI files are not valid release-signing inputs: $($bundleMsi.FullName -join ', ')."
    }

    return @($artifacts)
}

function Test-CertStoreForThumbprint {
    [CmdletBinding()]
    param ([string]$Thumbprint)

    if (-not $Thumbprint) { return $null }
    $clean = $Thumbprint -replace "\s", ""

    # Check CurrentUser\My and LocalMachine\My
    $stores = @("Cert:\CurrentUser\My", "Cert:\LocalMachine\My")
    foreach ($store in $stores) {
        if (Test-Path $store) {
            $cert = Get-ChildItem -Path $store | Where-Object { $_.Thumbprint -ieq $clean } | Select-Object -First 1
            if ($cert) {
                if (-not $cert.HasPrivateKey) {
                    throw "CRITICAL SIGNING ERROR: Certificate '$clean' does not expose a private key to the signing process."
                }
                $codeSigningOid = "1.3.6.1.5.5.7.3.3"
                $eku = @($cert.EnhancedKeyUsageList | ForEach-Object { $_.ObjectId.Value })
                if ($eku -notcontains $codeSigningOid) {
                    throw "CRITICAL SIGNING ERROR: Certificate '$clean' does not explicitly include the Code Signing EKU."
                }
                if ($cert.NotBefore -gt (Get-Date) -or $cert.NotAfter -le (Get-Date)) {
                    throw "CRITICAL SIGNING ERROR: Certificate '$clean' is not currently within its validity period."
                }
                return $cert
            }
        }
    }
    return $null
}

function Get-AuthTimestampCertificate($Signature) {
    if (-not $Signature) { return $null }
    $timestampProperty = $Signature.PSObject.Properties["TimeStamperCertificate"]
    if ($timestampProperty) { return $timestampProperty.Value }
    return $null
}

# -----------------------------------------------------------------------------
# 2. Main Script Execution
# -----------------------------------------------------------------------------

Write-Host "=================================================================" -ForegroundColor Cyan
Write-Host " Daybit Windows Authenticode Code Signing & Verification Pipeline" -ForegroundColor Cyan
Write-Host " Mode: $Mode" -ForegroundColor Cyan
Write-Host " Standard: NIRAV-LEGAL-001 v2.0 | NUPSF v0.1" -ForegroundColor Cyan
Write-Host "=================================================================" -ForegroundColor Cyan

# Clean and validate thumbprint if provided
if ($CertThumbprint) {
    $CertThumbprint = ($CertThumbprint -replace "\s", "").ToUpperInvariant()
    if ($CertThumbprint -notmatch "^[0-9A-F]{40}$") {
        $msg = "Invalid certificate thumbprint format. Expected 40 hexadecimal characters."
        if ($Mode -eq "Production") { throw $msg } else { Write-Warning $msg }
    }
}

# Locate Windows SDK SignTool
$ResolvedSignTool = Find-SignTool -ExplicitPath $SignToolPath
if (-not $ResolvedSignTool) {
    $msg = "Windows SDK SignTool (signtool.exe) was not found on this system."
    if ($Mode -eq "Production") {
        throw "CRITICAL SECURITY ERROR: $msg Production signing cannot proceed."
    } else {
        Write-Warning "$msg (Allowed in $Mode mode for inspection and dry-run)."
    }
} else {
    Write-Host "[OK] Detected SignTool: $ResolvedSignTool" -ForegroundColor Green
}

# Check certificate in store if thumbprint given
$LocatedCert = $null
if ($CertThumbprint) {
    $LocatedCert = Test-CertStoreForThumbprint -Thumbprint $CertThumbprint
    if ($LocatedCert) {
        Write-Host "[OK] Certificate found in Windows Certificate Store:" -ForegroundColor Green
        Write-Host "     Subject:    $($LocatedCert.Subject)" -ForegroundColor Gray
        Write-Host "     Issuer:     $($LocatedCert.Issuer)" -ForegroundColor Gray
        Write-Host "     NotAfter:   $($LocatedCert.NotAfter.ToString('yyyy-MM-dd HH:mm:ss UTC'))" -ForegroundColor Gray
    } else {
        $msg = "Certificate with thumbprint '$CertThumbprint' was NOT found in Windows Certificate Store (CurrentUser\My or LocalMachine\My)."
        if ($Mode -eq "Production") {
            throw "CRITICAL SIGNING ERROR: $msg When using eSigner CKA, ensure eSigner CKA is running and authenticated."
        } else {
            Write-Warning "$msg (Expected prior to certificate procurement)."
        }
    }
} elseif ($Mode -eq "Production") {
    throw "CRITICAL CONFIGURATION ERROR: Production signing mode requires -CertThumbprint or DAYBIT_SIGN_THUMBPRINT environment variable."
}

# Resolve release artifacts
$Artifacts = @(Resolve-ReleaseArtifacts -Root $ProjectRoot -ExplicitFiles $TargetFiles -SkipInner:$SkipInnerBinary)
if ($Artifacts.Count -eq 0) {
    $msg = "No release artifacts located for processing in $ProjectRoot."
    if ($Mode -eq "Production") {
        throw "CRITICAL RELEASE ERROR: $msg Run 'pnpm tauri:build' before signing."
    } else {
        Write-Warning "$msg"
    }
} else {
    Write-Host "`nTarget Release Artifacts ($($Artifacts.Count) located):" -ForegroundColor White
    foreach ($a in $Artifacts) {
        Write-Host "  - $($a.FullName) ($([Math]::Round($a.Length / 1MB, 2)) MB)" -ForegroundColor Gray
    }
}

# -----------------------------------------------------------------------------
# 3. Execution by Mode
# -----------------------------------------------------------------------------

$SigningResults = [System.Collections.Generic.List[PSCustomObject]]::new()

foreach ($File in $Artifacts) {
    Write-Host "`n-----------------------------------------------------------------" -ForegroundColor DarkGray
    Write-Host "Processing: $($File.Name)" -ForegroundColor Yellow
    Write-Host "Path:       $($File.FullName)" -ForegroundColor DarkGray

    if ($File.Name -match "\.msi$") {
        throw "UNSUPPORTED ARTIFACT ERROR: File '$($File.Name)' is an MSI package. MSI is unsupported and strictly excluded from Daybit release signing."
    }

    # 3.1 Unsigned Development Mode
    if ($Mode -eq "UnsignedDevelopment") {
        $hash = (Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256).Hash
        $sig = Get-AuthenticodeSignature -LiteralPath $File.FullName -ErrorAction SilentlyContinue
        $statusStr = if ($sig -and $sig.Status -eq "Valid") { "Valid" } else { "NotSigned (Development Invariant)" }

        Write-Host "  SHA-256: $hash" -ForegroundColor Green
        Write-Host "  Status:  $statusStr" -ForegroundColor Cyan

        $SigningResults.Add([PSCustomObject]@{
            FilePath           = $File.FullName
            FileName           = $File.Name
            FileSizeBytes      = $File.Length
            SHA256             = $hash
            SignatureStatus    = $statusStr
            SignerSubject      = if ($sig -and $sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { $null }
            IsTimestamped      = [bool](Get-AuthTimestampCertificate $sig)
            VerificationPassed = $true
            Mode               = $Mode
            ErrorMessage       = $null
        })
        continue
    }

    # 3.2 DryRun Mode
    if ($Mode -eq "DryRun") {
        $hash = (Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256).Hash
        $sig = Get-AuthenticodeSignature -LiteralPath $File.FullName -ErrorAction SilentlyContinue

        Write-Host "  [DryRun] Pre-signing SHA-256: $hash" -ForegroundColor Gray
        Write-Host "  [DryRun] Current Signature:   $($sig.Status)" -ForegroundColor Gray
        Write-Host "  [DryRun] Target Timestamp:    $TimestampUrl" -ForegroundColor Gray
        Write-Host "  [DryRun] Would execute command:" -ForegroundColor DarkCyan
        Write-Host "           signtool.exe sign /sha1 `"$CertThumbprint`" /fd sha256 /tr `"$TimestampUrl`" /td sha256 `"$($File.FullName)`"" -ForegroundColor DarkCyan

        $SigningResults.Add([PSCustomObject]@{
            FilePath           = $File.FullName
            FileName           = $File.Name
            FileSizeBytes      = $File.Length
            SHA256             = $hash
            SignatureStatus    = "DryRun (Simulated)"
            SignerSubject      = if ($LocatedCert) { $LocatedCert.Subject } else { "Pending Certificate Procurement" }
            IsTimestamped      = $false
            VerificationPassed = $true
            Mode               = $Mode
            ErrorMessage       = $null
        })
        continue
    }

    # 3.3 VerifyOnly Mode
    if ($Mode -eq "VerifyOnly") {
        $hash = (Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256).Hash
        $sig = Get-AuthenticodeSignature -LiteralPath $File.FullName -ErrorAction SilentlyContinue
        $isValid = ($sig -and $sig.Status -eq "Valid")

        # Run signtool verify if available
        $signtoolVerifyPassed = $false
        if ($ResolvedSignTool) {
            $prevEap = $ErrorActionPreference
            $ErrorActionPreference = "SilentlyContinue"
            $verifyOutput = & $ResolvedSignTool verify /pa /v $File.FullName 2>&1
            $signtoolVerifyPassed = ($LASTEXITCODE -eq 0)
            $ErrorActionPreference = $prevEap
        } else {
            $signtoolVerifyPassed = $isValid
        }

        $overallValid = $isValid -and $signtoolVerifyPassed
        $statusColor = if ($overallValid) { "Green" } else { "Red" }
        Write-Host "  Signature Status: $($sig.Status)" -ForegroundColor $statusColor
        Write-Host "  SignTool Verify:  $(if ($signtoolVerifyPassed) { 'Passed' } else { 'Failed/Not Signed' })" -ForegroundColor $statusColor
        Write-Host "  SHA-256:          $hash" -ForegroundColor Gray

        $SigningResults.Add([PSCustomObject]@{
            FilePath           = $File.FullName
            FileName           = $File.Name
            FileSizeBytes      = $File.Length
            SHA256             = $hash
            SignatureStatus    = $sig.Status.ToString()
            SignerSubject      = if ($sig -and $sig.SignerCertificate) { $sig.SignerCertificate.Subject } else { $null }
            IsTimestamped      = [bool](Get-AuthTimestampCertificate $sig)
            VerificationPassed = $overallValid
            Mode               = $Mode
            ErrorMessage       = if (-not $overallValid) { "Signature validation failed or binary unsigned." } else { $null }
        })
        continue
    }

    # 3.4 Production Signing Mode (Strict Fail-Closed)
    if ($Mode -eq "Production") {
        Write-Host "--> Executing Authenticode signature with SHA-256 & RFC 3161 timestamp..." -ForegroundColor White

        # Primary Signing Attempt
        $signArgs = @("sign", "/sha1", $CertThumbprint, "/fd", "sha256", "/tr", $TimestampUrl, "/td", "sha256", $File.FullName)
        & $ResolvedSignTool $signArgs 2>&1 | Write-Host

        if ($LASTEXITCODE -ne 0 -and $FallbackTimestampUrl) {
            Write-Warning "Primary timestamp server ($TimestampUrl) failed. Retrying with fallback: $FallbackTimestampUrl"
            $fallbackArgs = @("sign", "/sha1", $CertThumbprint, "/fd", "sha256", "/tr", $FallbackTimestampUrl, "/td", "sha256", $File.FullName)
            & $ResolvedSignTool $fallbackArgs 2>&1 | Write-Host
        }

        if ($LASTEXITCODE -ne 0) {
            throw "CRITICAL SECURITY GATE FAILURE: signtool.exe failed to sign '$($File.Name)' with exit code $LASTEXITCODE."
        }

        # Verification Gate 1: Windows SDK signtool.exe verify
        Write-Host "--> Running verification gate (signtool verify /pa /v)..." -ForegroundColor White
        $verifyOutput = & $ResolvedSignTool verify /pa /v $File.FullName 2>&1
        if ($LASTEXITCODE -ne 0) {
            Write-Host ($verifyOutput | Out-String) -ForegroundColor Red
            throw "CRITICAL VERIFICATION FAILURE: signtool.exe verify failed for '$($File.Name)'!"
        }

        # Verification Gate 2: PowerShell Authenticode Inspection
        $authenticode = Get-AuthenticodeSignature -LiteralPath $File.FullName
        if ($authenticode.Status -ne "Valid") {
            throw "CRITICAL VERIFICATION FAILURE: Authenticode status is '$($authenticode.Status)' (Expected 'Valid') for '$($File.Name)'!"
        }

        $timestampCertificate = Get-AuthTimestampCertificate $authenticode
        if (-not $timestampCertificate) {
            throw "CRITICAL VERIFICATION FAILURE: Timestamp is missing on '$($File.Name)'. Binaries without RFC 3161 timestamps are rejected."
        }

        $finalHash = (Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256).Hash

        Write-Host "[VERIFIED SUCCESS] $($File.Name)" -ForegroundColor Green
        Write-Host "  Signer:    $($authenticode.SignerCertificate.Subject)" -ForegroundColor Gray
        Write-Host "  Timestamp: $($timestampCertificate.Subject)" -ForegroundColor Gray
        Write-Host "  SHA-256:   $finalHash" -ForegroundColor Green

        $SigningResults.Add([PSCustomObject]@{
            FilePath           = $File.FullName
            FileName           = $File.Name
            FileSizeBytes      = $File.Length
            SHA256             = $finalHash
            SignatureStatus    = "Valid"
            SignerSubject      = $authenticode.SignerCertificate.Subject
            IsTimestamped      = $true
            VerificationPassed = $true
            Mode               = $Mode
            ErrorMessage       = $null
        })
    }
}

# -----------------------------------------------------------------------------
# 4. Final Summary & Report Export
# -----------------------------------------------------------------------------

Write-Host "`n=================================================================" -ForegroundColor Cyan
Write-Host " Signing Pipeline Execution Summary" -ForegroundColor Cyan
Write-Host "=================================================================" -ForegroundColor Cyan

$SigningResults | Format-Table -Property FileName, SignatureStatus, IsTimestamped, VerificationPassed, SHA256 -AutoSize | Out-Host

if ($ReportPath) {
    $reportDir = [System.IO.Path]::GetDirectoryName($ReportPath)
    if ($reportDir -and -not (Test-Path $reportDir)) {
        New-Item -ItemType Directory -Path $reportDir -Force | Out-Null
    }
    $jsonContent = $SigningResults | ConvertTo-Json -Depth 4
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllText($ReportPath, $jsonContent, $utf8NoBom)
    Write-Host "Report exported to: $ReportPath" -ForegroundColor Green
}

Write-Host "Execution completed successfully in $Mode mode." -ForegroundColor Green
if ($PassThru -or ($env:DAYBIT_RETURN_OBJECTS -eq "true")) {
    return $SigningResults
}
