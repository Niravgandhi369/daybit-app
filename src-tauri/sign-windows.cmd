@echo off
setlocal
call "%~dp0..\scripts\sign-windows.cmd" %*
exit /b %ERRORLEVEL%

