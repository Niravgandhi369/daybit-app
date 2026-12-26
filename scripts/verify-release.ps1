<#
.SYNOPSIS
  Generate a portable release manifest or verify a complete release against a separately supplied manifest.
.DESCRIPTION
  GenerateManifest is the only mode that writes output and refuses to overwrite it.
  Verify, StrictUnsigned, and StrictSigned are read-only and require an expected manifest.
  Strict modes verify the exact core NSIS artifact set. Extension archives are optional
  only when explicitly enabled; this switch does not establish a distribution policy.
#>
[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("GenerateManifest", "Verify", "StrictUnsigned", "StrictSigned")]
    [string]$Mode,

    [string]$ProjectRoot,
    [string]$ManifestPath,
    [string]$ExpectedManifestPath = $env:DAYBIT_EXPECTED_RELEASE_MANIFEST,
    [string]$Sha256SumsPath,
    [switch]$IncludeExtensionArchives
)

Set-StrictMode -Version Latest
$ErrorActionPreference = "Stop"

if (-not $ProjectRoot) {
    $ProjectRoot = if ($PSScriptRoot) {
        (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
    } else {
        (Get-Location).Path
    }
} else {
    $ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
}

function Stop-ReleaseCheck([string]$Message) {
    throw "RELEASE VERIFICATION FAILED: $Message"
}

function Test-AuthenticodeTimestamp($Signature) {
    if (-not $Signature) { return $false }
    $timestampProperty = $Signature.PSObject.Properties["TimeStamperCertificate"]
    return [bool]($timestampProperty -and $timestampProperty.Value)
}

function Get-RelativeArtifactPath([string]$FullPath, [string]$Root) {
    $rootFull = [System.IO.Path]::GetFullPath($Root).TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
    $fileFull = [System.IO.Path]::GetFullPath($FullPath)
    if (-not $fileFull.StartsWith($rootFull, [System.StringComparison]::OrdinalIgnoreCase)) {
        Stop-ReleaseCheck "Artifact '$fileFull' is outside the repository root."
    }
    return $fileFull.Substring($rootFull.Length).Replace('\', '/')
}

function Get-ApprovedArtifacts([string]$Root, [bool]$WithExtensionArchives) {
    $configPath = Join-Path $Root "src-tauri\tauri.conf.json"
    $cargoPath = Join-Path $Root "src-tauri\Cargo.toml"
    if (-not (Test-Path -LiteralPath $configPath)) { Stop-ReleaseCheck "Missing Tauri configuration." }
    if (-not (Test-Path -LiteralPath $cargoPath)) { Stop-ReleaseCheck "Missing Cargo manifest." }

    $config = Get-Content -LiteralPath $configPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $targets = @($config.bundle.targets | ForEach-Object { [string]$_ })
    if ($targets.Count -ne 1 -or $targets[0] -ne "nsis") {
        Stop-ReleaseCheck "Tauri bundle.targets must be exactly ['nsis']; found [$($targets -join ', ')]."
    }
    $cargo = Get-Content -LiteralPath $cargoPath -Raw -Encoding UTF8
    if ($cargo -notmatch '(?s)\[\[bin\]\][^\[]*name\s*=\s*"daybit-host"') {
        Stop-ReleaseCheck "Cargo manifest does not declare the expected daybit-host binary target."
    }

    $resources = $config.bundle.resources
    if ($resources."../src/extension/manifests/daybit-host-chrome.json" -ne "daybit-host-chrome.json" -or
        $resources."../src/extension/manifests/daybit-host-firefox.json" -ne "daybit-host-firefox.json") {
        Stop-ReleaseCheck "Tauri resource mappings must install both distinct native host manifests as siblings."
    }
    if ($config.bundle.windows.nsis.template -ne "nsis/installer.nsi" -or
        $config.bundle.windows.nsis.installerHooks -ne "nsis/hooks.nsh") {
        Stop-ReleaseCheck "Tauri NSIS template or lifecycle hook configuration is missing or unexpected."
    }

    $templatePath = Join-Path $Root "src-tauri\nsis\installer.nsi"
    $hooksPath = Join-Path $Root "src-tauri\nsis\hooks.nsh"
    foreach ($path in @($templatePath, $hooksPath)) {
        if (-not (Test-Path -LiteralPath $path)) { Stop-ReleaseCheck "Missing required NSIS source '$path'." }
    }
    $template = Get-Content -LiteralPath $templatePath -Raw -Encoding UTF8
    $hooks = Get-Content -LiteralPath $hooksPath -Raw -Encoding UTF8
    if ($template -match 'deleteAppData|DeleteAppDataCheckbox|RmDir\s+/r\s+.*APPDATA') {
        Stop-ReleaseCheck "NSIS template contains an application-data deletion path."
    }
    if ($hooks -match 'taskkill\s+/F|TerminateProcess') {
        Stop-ReleaseCheck "NSIS hooks contain a forbidden force-kill path."
    }

    $releaseDir = Join-Path $Root "src-tauri\target\release"
    $bundleDir = Join-Path $releaseDir "bundle"
    $nsisDir = Join-Path $bundleDir "nsis"
    $rootExecutables = @(Get-ChildItem -LiteralPath $releaseDir -File -Filter "*.exe" -ErrorAction SilentlyContinue)
    $unexpectedRootExecutables = @($rootExecutables | Where-Object { $_.Name -cnotin @("daybit-desktop.exe", "daybit-host.exe") })
    if ($unexpectedRootExecutables.Count -gt 0) {
        Stop-ReleaseCheck "Unexpected or stale executable(s) exist in target/release/: $($unexpectedRootExecutables.Name -join ', ')."
    }
    $generatedNsi = Join-Path $releaseDir "nsis\x64\installer.nsi"
    if (-not (Test-Path -LiteralPath $generatedNsi)) { Stop-ReleaseCheck "Generated NSIS source is missing." }
    $generated = Get-Item -LiteralPath $generatedNsi
    $installerSource = Get-Item -LiteralPath $templatePath
    $hookSource = Get-Item -LiteralPath $hooksPath
    if ($generated.LastWriteTimeUtc -lt $installerSource.LastWriteTimeUtc -or $generated.LastWriteTimeUtc -lt $hookSource.LastWriteTimeUtc) {
        Stop-ReleaseCheck "Generated NSIS source is older than its template or hook input; rebuild before verification."
    }

    if (-not (Test-Path -LiteralPath $nsisDir)) { Stop-ReleaseCheck "NSIS bundle directory is missing." }
    $setupName = "Daybit_$($config.version)_x64-setup.exe"
    $expectedSetup = Join-Path $nsisDir $setupName
    $allBundleExes = @(Get-ChildItem -LiteralPath $bundleDir -Recurse -File -Filter "*.exe" -ErrorAction SilentlyContinue)
    $unexpectedExe = @($allBundleExes | Where-Object { $_.FullName -ine $expectedSetup })
    if ($unexpectedExe.Count -gt 0) {
        Stop-ReleaseCheck "Unexpected or stale executable(s) exist under bundle/: $($unexpectedExe.FullName -join ', ')."
    }
    $msiFiles = @(Get-ChildItem -LiteralPath $bundleDir -Recurse -File -Filter "*.msi" -ErrorAction SilentlyContinue)
    if ($msiFiles.Count -gt 0) { Stop-ReleaseCheck "MSI artifact(s) are unsupported: $($msiFiles.FullName -join ', ')." }
    if (-not (Test-Path -LiteralPath $expectedSetup)) { Stop-ReleaseCheck "Required NSIS setup artifact '$setupName' is missing." }

    $installer = Get-Item -LiteralPath $expectedSetup
    if ($installer.LastWriteTimeUtc -lt $generated.LastWriteTimeUtc) {
        Stop-ReleaseCheck "NSIS installer is older than generated NSIS source; rebuild before verification."
    }

    $basePaths = @(
        "src-tauri/target/release/bundle/nsis/$setupName",
        "src-tauri/target/release/daybit-desktop.exe",
        "src-tauri/target/release/daybit-host.exe",
        "src/extension/manifests/daybit-host-chrome.json",
        "src/extension/manifests/daybit-host-firefox.json"
    )
    $paths = [System.Collections.Generic.List[string]]::new()
    foreach ($relative in $basePaths) { $paths.Add($relative) }
    if ($WithExtensionArchives) {
        $paths.Add("dist-extension/daybit-chromium-v$($config.version).zip")
        $paths.Add("dist-extension/daybit-firefox-v$($config.version).zip")
    }

    $artifacts = [System.Collections.Generic.List[object]]::new()
    foreach ($relative in $paths) {
        $absolute = Join-Path $Root ($relative.Replace('/', '\'))
        if (-not (Test-Path -LiteralPath $absolute -PathType Leaf)) { Stop-ReleaseCheck "Required artifact '$relative' is missing." }
        $item = Get-Item -LiteralPath $absolute
        if ($item.Length -le 0) { Stop-ReleaseCheck "Required artifact '$relative' is empty." }
        if ($relative -match '\.json$') {
            try { $manifest = Get-Content -LiteralPath $absolute -Raw -Encoding UTF8 | ConvertFrom-Json }
            catch { Stop-ReleaseCheck "Native host manifest '$relative' is invalid JSON." }
            if ($manifest.name -ne "app.daybit.desktop" -or $manifest.path -ne "daybit-host.exe" -or $manifest.type -ne "stdio") {
                Stop-ReleaseCheck "Native host manifest '$relative' violates the host identity or sibling-path contract."
            }
            $manifestProps = @($manifest.PSObject.Properties.Name)
            $hasFirefoxField = $manifestProps -contains "allowed_extensions"
            $hasChromiumField = $manifestProps -contains "allowed_origins"
            if ($relative -match 'chrome' -and (@($manifest.allowed_origins).Count -eq 0 -or $hasFirefoxField)) {
                Stop-ReleaseCheck "Chromium host manifest has missing origins or Firefox-only fields."
            }
            if ($relative -match 'firefox' -and (-not $hasFirefoxField -or @($manifest.allowed_extensions).Count -eq 0 -or $hasChromiumField)) {
                Stop-ReleaseCheck "Firefox host manifest has missing extension IDs or Chromium-only fields."
            }
        }
        $auth = $null
        if ($item.Extension -ieq ".exe") { $auth = Get-AuthenticodeSignature -LiteralPath $absolute }
        $artifacts.Add([pscustomobject]@{
            Path = $relative
            FullName = $absolute
            File = $item
            Sha256 = (Get-FileHash -LiteralPath $absolute -Algorithm SHA256).Hash.ToLowerInvariant()
            Authenticode = $auth
        })
    }
    return $artifacts.ToArray()
}

function Assert-ExpectedManifest([string]$Path, [object[]]$Artifacts, [string]$RequiredSignatureMode) {
    if ([string]::IsNullOrWhiteSpace($Path)) { Stop-ReleaseCheck "Set -ExpectedManifestPath or DAYBIT_EXPECTED_RELEASE_MANIFEST to a trusted, independently supplied manifest." }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { Stop-ReleaseCheck "Expected manifest '$Path' does not exist." }
    try { $expected = Get-Content -LiteralPath $Path -Raw -Encoding UTF8 | ConvertFrom-Json }
    catch { Stop-ReleaseCheck "Expected manifest is invalid JSON." }
    if ($expected.schemaVersion -ne 1 -or -not $expected.artifacts) { Stop-ReleaseCheck "Expected manifest schemaVersion 1 and artifacts are required." }
    $currentConfig = Get-Content -LiteralPath (Join-Path $ProjectRoot "src-tauri\tauri.conf.json") -Raw | ConvertFrom-Json
    if ($expected.productName -cne "Daybit" -or [string]$expected.version -cne [string]$currentConfig.version) {
        Stop-ReleaseCheck "Expected manifest product/version does not match the current Daybit release configuration."
    }

    $expectedArtifacts = @($expected.artifacts)
    $expectedPaths = @($expectedArtifacts | ForEach-Object { [string]$_.path })
    $actualPaths = @($Artifacts | ForEach-Object { [string]$_.Path })
    foreach ($p in $expectedPaths) {
        if ([string]::IsNullOrWhiteSpace($p) -or [System.IO.Path]::IsPathRooted($p) -or $p.Contains('\') -or $p -match '(^|/)\.\.?(/|$)') {
            Stop-ReleaseCheck "Manifest path '$p' is not a safe portable repository-relative path using '/'."
        }
    }
    $uniqueExpected = (@($expectedPaths | Sort-Object -Unique) -join "`n")
    $sortedExpected = (@($expectedPaths | Sort-Object) -join "`n")
    if ($uniqueExpected -ne $sortedExpected) {
        Stop-ReleaseCheck "Expected manifest contains duplicate artifact paths."
    }
    $expectedSet = (@($expectedPaths | Sort-Object) -join "`n")
    $actualSet = (@($actualPaths | Sort-Object) -join "`n")
    if ($expectedSet -cne $actualSet) {
        Stop-ReleaseCheck "Expected and actual artifact sets differ. Expected=[$($expectedPaths -join ', ')]; actual=[$($actualPaths -join ', ')]."
    }

    foreach ($artifact in $Artifacts) {
        $record = @($expectedArtifacts | Where-Object { $_.path -ceq $artifact.Path })[0]
        if ($record.sha256 -notmatch '^[0-9a-fA-F]{64}$') { Stop-ReleaseCheck "Manifest SHA-256 for '$($artifact.Path)' is malformed." }
        if ($record.sha256.ToLowerInvariant() -ne $artifact.Sha256) { Stop-ReleaseCheck "SHA-256 mismatch for '$($artifact.Path)'." }
        if ([long]$record.sizeBytes -ne [long]$artifact.File.Length) { Stop-ReleaseCheck "Size mismatch for '$($artifact.Path)'." }

        $actualSigningStatus = if ($artifact.File.Extension -ieq ".exe") {
            if ($artifact.Authenticode.Status -eq "Valid") { "Signed" } else { "Unsigned" }
        } else { "NotApplicable" }
        if ($record.signingStatus -ne $actualSigningStatus) { Stop-ReleaseCheck "Signing metadata mismatch for '$($artifact.Path)'." }
        $actualTimestamp = $false
        if ($artifact.File.Extension -ieq ".exe") { $actualTimestamp = Test-AuthenticodeTimestamp $artifact.Authenticode }
        if ([bool]$record.hasValidTimestamp -ne $actualTimestamp) { Stop-ReleaseCheck "Timestamp metadata mismatch for '$($artifact.Path)'." }

        if ($artifact.File.Extension -ieq ".exe") {
            $sig = $artifact.Authenticode
            if ($sig.Status -ne "Valid" -and $sig.Status -ne "NotSigned") { Stop-ReleaseCheck "Authenticode status '$($sig.Status)' for '$($artifact.Path)' is neither valid nor explicitly unsigned." }
            if ($RequiredSignatureMode -eq "StrictSigned") {
                if ($sig.Status -ne "Valid") { Stop-ReleaseCheck "'$($artifact.Path)' is not validly signed." }
                if (-not (Test-AuthenticodeTimestamp $sig)) { Stop-ReleaseCheck "'$($artifact.Path)' has no valid Authenticode timestamp." }
            } elseif ($RequiredSignatureMode -eq "StrictUnsigned" -and $sig.Status -ne "NotSigned") {
                Stop-ReleaseCheck "'$($artifact.Path)' is signed or invalid, but strict unsigned verification requires NotSigned."
            }
        }
    }

    return $expected
}

$ProjectRoot = (Resolve-Path -LiteralPath $ProjectRoot).Path
if ($Mode -eq "GenerateManifest") {
    if ([string]::IsNullOrWhiteSpace($ManifestPath)) { Stop-ReleaseCheck "GenerateManifest requires an explicit -ManifestPath." }
    if (Test-Path -LiteralPath $ManifestPath) { Stop-ReleaseCheck "Refusing to overwrite existing manifest '$ManifestPath'." }
    if ($Sha256SumsPath -and (Test-Path -LiteralPath $Sha256SumsPath)) { Stop-ReleaseCheck "Refusing to overwrite existing checksum list '$Sha256SumsPath'." }
    $artifacts = @(Get-ApprovedArtifacts -Root $ProjectRoot -WithExtensionArchives:$IncludeExtensionArchives)
    $conf = Get-Content -LiteralPath (Join-Path $ProjectRoot "src-tauri\tauri.conf.json") -Raw | ConvertFrom-Json
    $records = @($artifacts | ForEach-Object {
        $status = if ($_.File.Extension -ieq ".exe") {
            if ($_.Authenticode.Status -eq "Valid") { "Signed" } else { "Unsigned" }
        } else { "NotApplicable" }
        $timestamp = $false
        if ($_.File.Extension -ieq ".exe") { $timestamp = Test-AuthenticodeTimestamp $_.Authenticode }
        [pscustomobject]@{ path = $_.Path; sizeBytes = [long]$_.File.Length; sha256 = $_.Sha256; signingStatus = $status; hasValidTimestamp = $timestamp }
    })
    $data = [pscustomobject]@{ schemaVersion = 1; productName = "Daybit"; version = [string]$conf.version; generatedAtUtc = [DateTime]::UtcNow.ToString("o"); artifacts = $records }
    $manifestFullPath = [System.IO.Path]::GetFullPath($ManifestPath)
    $projectPrefix = [System.IO.Path]::GetFullPath($ProjectRoot).TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
    if ($manifestFullPath.StartsWith($projectPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
        Stop-ReleaseCheck "Generated trust manifests must be stored outside the repository artifact tree."
    }
    if ($Sha256SumsPath) {
        $sumsFullPath = [System.IO.Path]::GetFullPath($Sha256SumsPath)
        if ($sumsFullPath.StartsWith($projectPrefix, [System.StringComparison]::OrdinalIgnoreCase) -or $sumsFullPath -ieq $manifestFullPath) {
            Stop-ReleaseCheck "Generated checksum lists must be outside the repository and separate from the JSON manifest."
        }
    }
    $utf8NoBom = [System.Text.UTF8Encoding]::new($false)
    [System.IO.File]::WriteAllText($manifestFullPath, ($data | ConvertTo-Json -Depth 5), $utf8NoBom)
    if ($Sha256SumsPath) {
        $lines = @($records | ForEach-Object { "$($_.sha256)  $($_.path)" })
        [System.IO.File]::WriteAllLines($sumsFullPath, $lines, $utf8NoBom)
    }
    Write-Host "Generated portable manifest for $($records.Count) artifacts at '$manifestFullPath'. This output is not trusted until independently distributed and verified."
    exit 0
}

$strictMode = if ($Mode -eq "StrictSigned" -or $Mode -eq "StrictUnsigned") { $Mode } else { "Any" }
$artifacts = @(Get-ApprovedArtifacts -Root $ProjectRoot -WithExtensionArchives:$IncludeExtensionArchives)
$expected = Assert-ExpectedManifest -Path $ExpectedManifestPath -Artifacts $artifacts -RequiredSignatureMode $strictMode
Write-Host "[PASS] $Mode verified exact artifact set ($($artifacts.Count) files) against supplied expected manifest '$ExpectedManifestPath'."
if ($Mode -eq "StrictSigned") { Write-Host "[SIGNING] All executable artifacts have valid signatures and timestamps." }
elseif ($Mode -eq "StrictUnsigned") { Write-Host "[SIGNING] All executable artifacts are explicitly NotSigned. This is not approval to distribute publicly." }
else { Write-Host "[SIGNING] Signature state inspected; no release policy was inferred." }
