@echo off
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-mobile-local.ps1" %*
echo.
echo Press any key to close this window. The backend, web and Expo windows keep running.
pause >nul
