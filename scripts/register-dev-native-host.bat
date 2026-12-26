@echo off
setlocal EnableDelayedExpansion
cd /d "%~dp0.."

set "ROOT=%CD%"
set "EXE_PATH=%ROOT%\src-tauri\target\debug\daybit-host.exe"
set "JSON_EXE_PATH=%EXE_PATH:\=\\%"

set "MANIFEST_CHROME=%ROOT%\src-tauri\target\debug\daybit-host-chrome.json"
set "MANIFEST_FIREFOX=%ROOT%\src-tauri\target\debug\daybit-host-firefox.json"
set "BACKUP_FILE=%ROOT%\scripts\.native_host_backup.txt"

echo ========================================================
echo Daybit DEV PREVIEW - Register Native Messaging Host
echo ========================================================
echo Binary:                 %EXE_PATH%
echo Chrome/Brave/Edge JSON: %MANIFEST_CHROME%
echo Firefox JSON:           %MANIFEST_FIREFOX%
echo Backup State File:      %BACKUP_FILE%
echo.

if not exist "%EXE_PATH%" (
  echo [ERROR] %EXE_PATH% not found! Please build the target first.
  pause
  exit /b 1
)

:: Write Chrome manifest with absolute escaped path
(
  echo {
  echo   "name": "app.daybit.desktop",
  echo   "description": "Daybit Desktop Native Messaging Host",
  echo   "path": "!JSON_EXE_PATH!",
  echo   "type": "stdio",
  echo   "allowed_origins": [
  echo     "chrome-extension://mkiklibmjakkbpdlalfdabocieimhjcj/"
  echo   ]
  echo }
) > "%MANIFEST_CHROME%"

:: Write Firefox manifest with absolute escaped path
(
  echo {
  echo   "name": "app.daybit.desktop",
  echo   "description": "Daybit Desktop Native Messaging Host",
  echo   "path": "!JSON_EXE_PATH!",
  echo   "type": "stdio",
  echo   "allowed_extensions": [
  echo     "daybit-tracker@daybit.app"
  echo   ]
  echo }
) > "%MANIFEST_FIREFOX%"

:: If previous backup file exists, load prior backup states
if exist "%BACKUP_FILE%" (
  for /f "usebackq tokens=1,* delims==" %%A in ("%BACKUP_FILE%") do (
    set "PRIOR_%%A=%%B"
  )
)

:: Clear new backup state
set "STATE_CHROME="
set "STATE_BRAVE="
set "STATE_EDGE="
set "STATE_FIREFOX="

:: Helper subroutine for each browser:
:: 1. Google Chrome
call :ProcessBrowser "CHROME" "Google Chrome" "HKCU\Software\Google\Chrome\NativeMessagingHosts\app.daybit.desktop" "%MANIFEST_CHROME%"

:: 2. Brave Browser
call :ProcessBrowser "BRAVE" "Brave Browser" "HKCU\Software\BraveSoftware\Brave-Browser\NativeMessagingHosts\app.daybit.desktop" "%MANIFEST_CHROME%"

:: 3. Microsoft Edge
call :ProcessBrowser "EDGE" "Microsoft Edge" "HKCU\Software\Microsoft\Edge\NativeMessagingHosts\app.daybit.desktop" "%MANIFEST_CHROME%"

:: 4. Mozilla Firefox
call :ProcessBrowser "FIREFOX" "Mozilla Firefox" "HKCU\Software\Mozilla\NativeMessagingHosts\app.daybit.desktop" "%MANIFEST_FIREFOX%"

:: Persist backup state to file
(
  echo CHROME=!STATE_CHROME!
  echo BRAVE=!STATE_BRAVE!
  echo EDGE=!STATE_EDGE!
  echo FIREFOX=!STATE_FIREFOX!
  echo DEV_MANIFEST_CHROME=%MANIFEST_CHROME%
  echo DEV_MANIFEST_FIREFOX=%MANIFEST_FIREFOX%
) > "%BACKUP_FILE%"

echo.
echo ========================================================
echo Registration process complete.
echo State saved to: %BACKUP_FILE%
echo.
echo Real browsers will now communicate directly with Daybit DEV PREVIEW:
echo   %EXE_PATH%
echo When finished testing, run scripts\unregister-dev-native-host.bat
echo to cleanly remove DEV entries and restore any previous registrations.
echo ========================================================
echo.
pause
exit /b 0

:ProcessBrowser
set "B_ID=%~1"
set "B_NAME=%~2"
set "B_KEY=%~3"
set "B_MANIFEST=%~4"

set "EXISTING_VAL="
for /f "tokens=2,*" %%A in ('reg query "%B_KEY%" /ve 2^>nul ^| findstr /i "REG_SZ"') do (
  set "EXISTING_VAL=%%B"
)

if defined EXISTING_VAL (
  if /i "!EXISTING_VAL!"=="%B_MANIFEST%" (
    echo [INFO] %B_NAME%: Already registered to DEV manifest.
    if defined PRIOR_!B_ID! (
      set "STATE_!B_ID!=!PRIOR_%B_ID%!"
    ) else (
      set "STATE_!B_ID!=__NONE__"
    )
  ) else (
    echo.
    echo ----------------------------------------------------
    echo [WARNING] Existing registration detected for %B_NAME%:
    echo   Key:   %B_KEY%
    echo   Path:  !EXISTING_VAL!
    echo   DEV:   %B_MANIFEST%
    set "REPLACE_CHOICE=n"
    set /p "REPLACE_CHOICE=Do you want to temporarily replace this registration for DEV PREVIEW? (y/N): "
    if /i "!REPLACE_CHOICE!"=="y" (
      set "STATE_!B_ID!=!EXISTING_VAL!"
      reg add "%B_KEY%" /ve /t REG_SZ /d "%B_MANIFEST%" /f >nul
      if !ERRORLEVEL! equ 0 (
        echo [OK] Saved previous path and registered DEV PREVIEW for %B_NAME%.
      ) else (
        echo [FAIL] Registry write failed for %B_NAME%.
      )
    ) else (
      echo [PRESERVED] Kept existing registration for %B_NAME% untouched.
      set "STATE_!B_ID!=!EXISTING_VAL!"
    )
    echo ----------------------------------------------------
    echo.
  )
) else (
  set "STATE_!B_ID!=__NONE__"
  reg add "%B_KEY%" /ve /t REG_SZ /d "%B_MANIFEST%" /f >nul
  if !ERRORLEVEL! equ 0 (
    echo [OK] Registered DEV PREVIEW for %B_NAME%
  ) else (
    echo [FAIL] Registration failed for %B_NAME%
  )
)
exit /b 0
