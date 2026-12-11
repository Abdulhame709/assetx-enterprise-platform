@echo off
rem AssetX - run the backend from the compiled production build (dist/main.js).
rem The local PostgreSQL connection comes from backend\.env.
setlocal
cd /d "%~dp0..\backend"
if not exist "package.json" (
  echo backend\package.json was not found.
  pause
  exit /b 1
)

echo [backend] building TypeScript ...
call npm run build
if errorlevel 1 (
  echo [backend] build failed. The server was not started.
  pause
  exit /b 1
)

echo [backend] starting node dist/main.js ...
call npm start
