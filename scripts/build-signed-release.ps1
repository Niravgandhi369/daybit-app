[CmdletBinding()]
param()

$ErrorActionPreference = "Stop"
$env:DAYBIT_SIGNING_MODE = "Production"
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
Push-Location $projectRoot
try {
    & pnpm prepare:native-host
    if ($LASTEXITCODE -ne 0) { throw "Native host preparation failed with exit code $LASTEXITCODE." }

    & pnpm build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed with exit code $LASTEXITCODE." }

    & pnpm exec tauri build -c src-tauri/tauri.signed.conf.json --bundles nsis
    if ($LASTEXITCODE -ne 0) {
        throw "Signed NSIS build failed with exit code $LASTEXITCODE."
    }
} finally {
    Pop-Location
}
