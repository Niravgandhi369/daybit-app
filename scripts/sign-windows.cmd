@echo off
setlocal enabledelayedexpansion

:: Daybit Authenticode Signing Dispatcher for Tauri Bundler
:: Dispatches single target binary (%1) to PowerShell signing pipeline.

set "SCRIPT_DIR=%~dp0"
set "PS1_PATH=%SCRIPT_DIR%sign-windows.ps1"

if not exist "%PS1_PATH%" (
    echo [ERROR] Cannot find signing script at %PS1_PATH%
    exit /b 1
)

:: Support paths with spaces passed either quoted ("%~1") or unquoted ("%*")
set "TARGET_PATH=%~1"
if not "%~2"=="" (
    set "TARGET_PATH=%*"
)

powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%PS1_PATH%" -Mode Production -TargetFiles "!TARGET_PATH!"
exit /b %ERRORLEVEL%

