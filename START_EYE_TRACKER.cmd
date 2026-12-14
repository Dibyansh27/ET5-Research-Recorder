@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Start-TobiiResearch.ps1"
set "ET5_EXIT=%ERRORLEVEL%"
echo.
if not "%ET5_EXIT%"=="0" echo Start failed. Run CHECK_STATUS.cmd and read docs\TROUBLESHOOTING.md.
pause
exit /b %ET5_EXIT%
