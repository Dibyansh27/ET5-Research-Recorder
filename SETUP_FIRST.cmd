@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0Setup-Windows.ps1"
set "ET5_EXIT=%ERRORLEVEL%"
echo.
if not "%ET5_EXIT%"=="0" echo Setup did not finish successfully. Read the message above.
pause
exit /b %ET5_EXIT%
