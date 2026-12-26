@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0.."

set "ROOT=%CD%"
set "MANIFEST_CHROME=%ROOT%\src-tauri\target\debug\daybit-host-chrome.json"
set "MANIFEST_FIREFOX=%ROOT%\src-tauri\target\debug\daybit-host-firefox.json"
set "BACKUP_FILE=%ROOT%\scripts\.native_host_backup.txt"

echo ========================================================
echo Daybit DEV PREVIEW - Unregister Native Messaging Host
echo ========================================================
echo Backup State File: %BACKUP_FILE%
echo.

if exist "%BACKUP_FILE%" (
  for /f "usebackq tokens=1,* delims==" %%A in ("%BACKUP_FILE%") do (
    set "BACKUP_%%A=%%B"
  )
)

:: 1. Google Chrome
call :UnregisterBrowser "CHROME" "Google Chrome" "HKCU\Software\Google\Chrome\NativeMessagingHosts\app.daybit.desktop" "%MANIFEST_CHROME%"

:: 2. Brave Browser
call :UnregisterBrowser "BRAVE" "Brave Browser" "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\app.daybit.desktop" "%MANIFEST_CHROME%"

:: 3. Microsoft Edge
call :UnregisterBrowser "EDGE" "Microsoft Edge" "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\app.daybit.desktop" "%MANIFEST_CHROME%"

:: 4. Mozilla Firefox
call :UnregisterBrowser "FIREFOX" "Mozilla Firefox" "HKCU\Software\Mozilla\NativeMessagingHosts\app.daybit.desktop" "%MANIFEST_FIREFOX%"

:: Clean up backup file if all handled
if exist "%BACKUP_FILE%" (
  del "%BACKUP_FILE%" >nul 2>&1
  echo [OK] Removed backup state file.
)

echo.
echo ========================================================
echo Daybit DEV PREVIEW native messaging hosts unregistered cleanly.
echo All original registrations restored or cleaned up.
echo ========================================================
echo.
pause
exit /b 0

:UnregisterBrowser
set "B_ID=%~1"
set "B_NAME=%~2"
set "B_KEY=%~3"
set "B_MANIFEST=%~4"

set "CURRENT_VAL="
for /f "tokens=2,*" %%A in ('reg query "%B_KEY%" /ve 2^>nul ^| findstr /i "REG_SZ"') do (
  set "CURRENT_VAL=%%B"
)

if not defined CURRENT_VAL (
  echo [INFO] %B_NAME%: No registration found in registry.
  exit /b 0
)

:: Verify current value points to our DEV PREVIEW manifest
if /i not "!CURRENT_VAL!"=="%B_MANIFEST%" (
  echo [PRESERVED] %B_NAME%: Registration points to another host:
  echo             "!CURRENT_VAL!"
  echo             Left untouched for safety.
  exit /b 0
)

:: Current value matches our DEV PREVIEW manifest - restore or delete
set "ORIG_VAL="
if defined BACKUP_!B_ID! (
  set "ORIG_VAL=!BACKUP_%B_ID%!"
)

if "!ORIG_VAL!"=="__NONE__" (
  reg delete "%B_KEY%" /f >nul 2>&1
  echo [REMOVED] %B_NAME%: Removed DEV PREVIEW registration.
) else if defined ORIG_VAL (
  if not "!ORIG_VAL!"=="" (
    reg add "%B_KEY%" /ve /t REG_SZ /d "!ORIG_VAL!" /f >nul
    echo [RESTORED] %B_NAME%: Restored previous registration:
    echo            "!ORIG_VAL!"
  ) else (
    reg delete "%B_KEY%" /f >nul 2>&1
    echo [REMOVED] %B_NAME%: Removed DEV PREVIEW registration.
  )
) else (
  :: No backup file, but value matches our dev manifest: safe to remove
  reg delete "%B_KEY%" /f >nul 2>&1
  echo [REMOVED] %B_NAME%: Removed DEV PREVIEW registration.
)

exit /b 0
