@echo off
rem AssetX - double-click launcher for the real local stack.
rem Starts PostgreSQL-backed backend + web + mobile console windows and opens
rem http://localhost:3000. Never uses dev:offline, so your real inventory data
rem in the local "assetx" database stays visible.
rem
rem Optional switches:  AssetX-Start.bat -NoMobile -NoBrowser
setlocal EnableExtensions
chcp 65001 >nul
title AssetX Launcher

powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-local.ps1" %*
set "EXITCODE=%ERRORLEVEL%"

echo.
if not "%EXITCODE%"=="0" echo Launcher finished with errors (code %EXITCODE%).
pause
exit /b %EXITCODE%
