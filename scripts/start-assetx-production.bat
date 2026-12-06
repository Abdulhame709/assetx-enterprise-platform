@echo off
setlocal EnableExtensions
chcp 65001 >nul
rem ============================================================================
rem AssetX - run the PRODUCTION build locally:
rem   1) backend: npm run build + node dist/main.js
rem   2) web:     next build (if needed) + standalone server
rem   3) mobile:  Expo/Metro for Expo Go on the phone
rem
rem Double-click rebuilds the web bundle when source files changed since the
rem last production build. Force a rebuild at any time:
rem   start-assetx-production.bat rebuild
rem ============================================================================

set "ROOT=%~dp0.."
for %%I in ("%ROOT%") do set "ROOT=%%~fI"
if not exist "%ROOT%\backend\package.json" set "ROOT=C:\Users\Elite\assetx-enterprise-platform-v2"

set "LANIP="
for /f "usebackq delims=" %%i in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\lan-ip.ps1"`) do set "LANIP=%%i"
if not defined LANIP set "LANIP=127.0.0.1"

echo.
echo   AssetX PRODUCTION build (local)
echo   ================================
echo   Root    : %ROOT%
echo   Web     : http://localhost:3000
echo   Backend : http://%LANIP%:3001
echo   Phone   : Expo Go  ^>  Backend http://%LANIP%:3001
if /i "%~1"=="rebuild" echo   Mode    : forced rebuild
echo.

powershell -NoProfile -Command "if ((Get-NetTCPConnection -State Listen -LocalPort 3001 -ErrorAction SilentlyContinue) -or (Get-NetTCPConnection -State Listen -LocalPort 3000 -ErrorAction SilentlyContinue)) { exit 1 }"
if not errorlevel 1 goto ports_free
echo   Port 3000 or 3001 is already in use.
echo   Close the existing AssetX windows first, or run:
echo     powershell -ExecutionPolicy Bypass -File "%ROOT%\scripts\start-mobile-local.ps1" -Stop
echo.
pause
exit /b 1

:ports_free
echo.

start "AssetX Backend PROD (3001)" cmd /k call "%ROOT%\scripts\run-backend-production.cmd"
if /i "%~1"=="rebuild" (
  start "AssetX Web PROD (3000)" cmd /k call "%ROOT%\scripts\run-web-production.cmd" rebuild
) else (
  start "AssetX Web PROD (3000)" cmd /k call "%ROOT%\scripts\run-web-production.cmd"
)
start "AssetX Mobile (Expo)" cmd /k "cd /d "%ROOT%\Mobile\AssetXMobile" && set REACT_NATIVE_PACKAGER_HOSTNAME=%LANIP% && pnpm start"

echo   Wait for these lines:
echo     Backend window : "AssetX Backend listening on :3001"
echo     Web window     : "Ready" / "started server on"
echo.
echo   PC browser : http://localhost:3000
echo   Phone      : Expo Go - scan the QR -^> Backend http://%LANIP%:3001
echo   Login      : your local PostgreSQL account (backend\.env)
echo.
echo   If a page fails with 500 after a code update, update the local schema:
echo     powershell -ExecutionPolicy Bypass -File "%ROOT%\scripts\db-migrate-local.ps1" -UseConfiguredLogin
echo.
echo   This window can be closed. The three server windows keep running.
pause
