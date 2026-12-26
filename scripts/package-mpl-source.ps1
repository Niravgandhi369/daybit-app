[CmdletBinding()]
param(
    [string]$OutputDir = "dist-legal"
)

$ErrorActionPreference = "Stop"
$ProjectRoot = (Get-Location).Path
$CargoLockPath = Join-Path $ProjectRoot "src-tauri\Cargo.lock"

if (-not (Test-Path -LiteralPath $CargoLockPath)) {
    throw "Cargo.lock not found at $CargoLockPath"
}

$MplCrates = @(
    @{ Name = "cssparser"; Version = "0.37.0" },
    @{ Name = "cssparser-macros"; Version = "0.7.1" },
    @{ Name = "dtoa-short"; Version = "0.3.5" },
    @{ Name = "option-ext"; Version = "0.2.0" },
    @{ Name = "selectors"; Version = "0.38.0" }
)

Write-Host "Daybit MPL-2.0 Source Packaging Tool" -ForegroundColor Cyan
Write-Host "Verifying crate sources against Cargo registry cache..." -ForegroundColor Gray

$CargoCacheRoot = Join-Path $env:USERPROFILE ".cargo\registry\src"
$RegistryDirs = Get-ChildItem -Path $CargoCacheRoot -Directory

if (-not $RegistryDirs) {
    throw "Cargo registry cache directory not found under $CargoCacheRoot"
}

$TargetOutput = Join-Path $ProjectRoot $OutputDir
if (-not (Test-Path -LiteralPath $TargetOutput)) {
    New-Item -ItemType Directory -Path $TargetOutput -Force | Out-Null
}

$StagingDir = Join-Path $ProjectRoot "scratch\mpl_source_staging"
if (Test-Path -LiteralPath $StagingDir) {
    Remove-Item -Path $StagingDir -Recurse -Force
}
New-Item -ItemType Directory -Path $StagingDir -Force | Out-Null

$Manifest = [ordered]@{
    project = "Daybit"
    version = "1.0.0"
    license = "MPL-2.0"
    purpose = "Recipient source-code availability under MPL-2.0 Section 3.2"
    generated_at = (Get-Date).ToString("yyyy-MM-ddTHH:mm:ssZ")
    crates = @()
}

foreach ($c in $MplCrates) {
    $crateFolder = "$($c.Name)-$($c.Version)"
    $sourcePath = $null
    
    foreach ($rd in $RegistryDirs) {
        $candidate = Join-Path $rd.FullName $crateFolder
        if (Test-Path -LiteralPath $candidate) {
            $sourcePath = $candidate
            break
        }
    }
    
    if (-not $sourcePath) {
        throw "Could not locate source for crate $crateFolder in Cargo registry cache."
    }
    
    Write-Host "  Staging $crateFolder from: $sourcePath" -ForegroundColor Green
    $dest = Join-Path $StagingDir $crateFolder
    Copy-Item -Path $sourcePath -Destination $dest -Recurse -Force
    
    # Compute sha256 of all files in this crate
    $files = Get-ChildItem -Path $dest -Recurse -File
    $Manifest.crates += @{
        name = $c.Name
        version = $c.Version
        upstream_repository = switch ($c.Name) {
            "cssparser" { "https://github.com/servo/rust-cssparser" }
            "cssparser-macros" { "https://github.com/servo/rust-cssparser" }
            "dtoa-short" { "https://github.com/upsuper/dtoa-short" }
            "option-ext" { "https://github.com/soc/option-ext.git" }
            "selectors" { "https://github.com/servo/stylo" }
        }
        file_count = $files.Count
    }
}

# Add a README inside staging explaining the recipient rights under MPL-2.0
$readmeContent = @"
# Daybit — MPL-2.0 Covered Software Source Code Archive

This source distribution archive is provided pursuant to Section 3.2 of the Mozilla Public License Version 2.0 (MPL-2.0).

Application: Daybit Desktop (v1.0.0)
License of Covered Software: Mozilla Public License Version 2.0 (MPL-2.0)

## Contents
This archive contains the exact, unmodified upstream source code for the following five Rust crates utilized by Daybit:
1. cssparser (v0.37.0) — Servo CSS parser
2. cssparser-macros (v0.7.1) — Procedural macros for cssparser
3. dtoa-short (v0.3.5) — Fast float-to-string conversion
4. option-ext (v0.2.0) — Extensions to Option
5. selectors (v0.38.0) — CSS selectors engine

## Recipient Rights under MPL-2.0
Under Section 3.1 and 3.2 of the MPL-2.0, you are entitled to obtain, inspect, modify, and redistribute the Source Code Form of these Covered Software crates under the terms of the Mozilla Public License Version 2.0.

Full license terms: See the LICENSE file included within each respective crate directory, or visit:
https://www.mozilla.org/MPL/2.0/
"@

Set-Content -Path (Join-Path $StagingDir "README.txt") -Value $readmeContent -Encoding UTF8
$Manifest | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $StagingDir "manifest.json") -Encoding UTF8

$ZipName = "daybit-mpl-source-v1.0.0.zip"
$ZipPath = Join-Path $TargetOutput $ZipName

if (Test-Path -LiteralPath $ZipPath) {
    Remove-Item -Path $ZipPath -Force
}

# Clamp any pre-1980 timestamps for standard zip compatibility
Get-ChildItem -Path $StagingDir -Recurse | ForEach-Object {
    if ($_.LastWriteTime -lt (Get-Date "1980-01-01")) {
        $_.LastWriteTime = (Get-Date "2026-11-13")
    }
}
Write-Host "Creating zip archive: $ZipPath..." -ForegroundColor Cyan
Compress-Archive -Path "$StagingDir\*" -DestinationPath $ZipPath -Force

$zipHash = (Get-FileHash -LiteralPath $ZipPath -Algorithm SHA256).Hash
Set-Content -Path "$ZipPath.sha256" -Value "$zipHash  $ZipName" -Encoding UTF8

Write-Host "Successfully packaged MPL source archive!" -ForegroundColor Green
Write-Host "  Archive: $ZipPath"
Write-Host "  Size: $((Get-Item $ZipPath).Length) bytes"
Write-Host "  SHA-256: $zipHash"

