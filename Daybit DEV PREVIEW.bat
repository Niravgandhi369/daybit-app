@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title Daybit DEV PREVIEW Launcher

:: 1. Ensure isolated WebView2 user data directory
set "WEBVIEW2_USER_DATA_FOLDER=%LOCALAPPDATA%\app.daybit.desktop.dev\EBWebView"
if not exist "%WEBVIEW2_USER_DATA_FOLDER%" mkdir "%WEBVIEW2_USER_DATA_FOLDER%"

:: 2. Launch Daybit DEV PREVIEW via robust PowerShell launcher
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\launch-dev-preview.ps1" %*
set "LAUNCH_EXIT_CODE=%ERRORLEVEL%"

:: 3. Diagnostic & Error Preservation Guard
:: If launch failed, keep CMD open with error details and pause
if "%LAUNCH_EXIT_CODE%" neq "0" (
    echo:
    echo ============================================================
    echo [ERROR] Daybit DEV PREVIEW failed to start - Exit Code %LAUNCH_EXIT_CODE%
    echo Diagnostic log available at: "%~dp0scripts\dev-preview-launcher.log"
    echo ============================================================
    echo:
    pause
    exit /b %LAUNCH_EXIT_CODE%
)
