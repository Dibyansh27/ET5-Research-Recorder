@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Stop-TobiiResearch.ps1"
set "ET5_EXIT=%ERRORLEVEL%"
echo.
if not "%ET5_EXIT%"=="0" echo Stop completed with a problem. Read the message above before unplugging.
pause
exit /b %ET5_EXIT%
