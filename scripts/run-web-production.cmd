@echo off
rem AssetX - run the Next.js production build locally.
rem Uses the standalone server because web/next.config.mjs sets output: 'standalone'.
rem Rebuilds automatically when source files are newer than the last build.
rem Pass "rebuild" to force a fresh next build.
setlocal
cd /d "%~dp0..\web"
if not exist "package.json" (
  echo web\package.json was not found.
  pause
  exit /b 1
)

set "NODE_ENV=production"
set "API_PROXY_TARGET=http://127.0.0.1:3001"

if /i "%~1"=="rebuild" goto build
if not exist ".next\standalone\server.js" goto build
rem Stale-build guard: BUILD_ID is written at the end of "next build". If any source
rem file is newer, the browser would get the previous bundle, so rebuild instead.
powershell -NoProfile -Command "$m = Get-Item '.next\BUILD_ID' -ErrorAction SilentlyContinue; if (-not $m) { exit 1 }; $files = @(Get-ChildItem 'src','public' -Recurse -File -ErrorAction SilentlyContinue); $files += @(Get-Item 'next.config.mjs','package.json','tsconfig.json','tailwind.config.ts','postcss.config.mjs' -ErrorAction SilentlyContinue); if (($files | Where-Object { $_.LastWriteTimeUtc -gt $m.LastWriteTimeUtc } | Select-Object -First 1)) { exit 1 }; exit 0"
if errorlevel 1 (
  echo [web] source files are newer than the last build; rebuilding ...
  goto build
)
echo [web] using the existing production build.
goto prepare

:build
echo [web] running next build (this can take a few minutes) ...
call npx next build
if errorlevel 1 (
  echo [web] build failed. The server was not started.
  pause
  exit /b 1
)

:prepare
if not exist ".next\standalone\server.js" (
  echo [web] .next\standalone\server.js is missing.
  pause
  exit /b 1
)

echo [web] copying static assets into the standalone folder ...
if exist ".next\standalone\.next\static" rmdir /s /q ".next\standalone\.next\static"
xcopy ".next\static" ".next\standalone\.next\static" /E /I /Y >nul
if exist "public" (
  if exist ".next\standalone\public" rmdir /s /q ".next\standalone\public"
  xcopy "public" ".next\standalone\public" /E /I /Y >nul
)

set "PORT=3000"
set "HOSTNAME=0.0.0.0"
echo [web] starting standalone server on http://localhost:3000 ...
cd /d ".next\standalone"
node server.js
