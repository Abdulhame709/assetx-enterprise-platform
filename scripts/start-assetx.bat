@echo off
rem AssetX - start backend, web and mobile (Expo) in three windows.
rem The backend uses the local PostgreSQL database configured in backend\.env
set ROOT=C:\Users\Elite\assetx-enterprise-platform-v2
start "AssetX Backend (3001)" cmd /k "cd /d %ROOT%\backend && npm run start:dev"
start "AssetX Web (3000)" cmd /k "cd /d %ROOT%\web && npm run dev"
start "AssetX Mobile (Expo)" cmd /k "cd /d %ROOT%\Mobile\AssetXMobile && pnpm start"
echo.
echo Wait for: "AssetX Backend listening on :3001" in the Backend window.
echo Open http://localhost:3000 on this PC.
echo In Expo Go (phone) use the Backend address:  http://192.168.160.63:3001
