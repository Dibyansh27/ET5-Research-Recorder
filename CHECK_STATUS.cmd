@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Get-TobiiStatus.ps1"
set "ET5_EXIT=%ERRORLEVEL%"
echo.
pause
exit /b %ET5_EXIT%
