# AssetX local launcher.
# Starts the real local stack (PostgreSQL -> backend -> web) in separate console
# windows. It never clears DATABASE_URL, so it always talks to the local
# PostgreSQL database (assetx) and never to the in-memory PGlite fallback.
#
# Usage (from a double-click or a terminal):
#   powershell -ExecutionPolicy Bypass -File scripts\start-local.ps1
#   ... -NoMobile        skip the Expo dev server window
#   ... -NoBrowser       do not open http://localhost:3000 automatically

[CmdletBinding()]
param(
    [switch]$NoMobile,
    [switch]$NoBrowser
)

$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$root = Split-Path -Parent $PSScriptRoot
$backendDir = Join-Path $root 'backend'
$webDir = Join-Path $root 'web'
$mobileDir = Join-Path $root 'Mobile\AssetXMobile'

function Write-Step($message) { Write-Host $message }
function Write-Ok($message) { Write-Host "[OK] $message" -ForegroundColor Green }
function Write-Warn2($message) { Write-Host "[WARN] $message" -ForegroundColor Yellow }
function Write-Err($message) { Write-Host "[ERROR] $message" -ForegroundColor Red }

function Test-PortListening([int]$port) {
    return [bool](Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)
}

Write-Step '=========================================================='
Write-Step '  AssetX - local launcher'
Write-Step '  Database : PostgreSQL 127.0.0.1:5432/assetx'
Write-Step '  Backend  : http://127.0.0.1:3001'
Write-Step '  Web      : http://localhost:3000'
Write-Step '=========================================================='
Write-Step ''

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Err 'Node.js was not found in PATH. Install Node.js 20+ and try again.'
    exit 1
}
if (-not (Test-Path (Join-Path $backendDir 'node_modules'))) {
    Write-Err 'Backend dependencies are missing. Run: npm --prefix backend install'
    exit 1
}
if (-not (Test-Path (Join-Path $webDir 'node_modules'))) {
    Write-Err 'Web dependencies are missing. Run: npm --prefix web install'
    exit 1
}
if (-not (Test-Path (Join-Path $backendDir '.env'))) {
    Write-Warn2 'backend\.env is missing. The backend would fall back to in-memory PGlite and look empty.'
    Write-Warn2 'Restore backend\.env before using real inventory data.'
}

# --- PostgreSQL ------------------------------------------------------------
$service = Get-Service -Name 'postgresql-x64-18' -ErrorAction SilentlyContinue
if ($null -eq $service) {
    Write-Warn2 'Service postgresql-x64-18 was not found. Assuming PostgreSQL runs another way.'
} elseif ($service.Status -eq 'Running') {
    Write-Ok 'PostgreSQL service is running.'
} else {
    Write-Warn2 'PostgreSQL service is not running. Trying to start it...'
    try {
        Start-Service -Name 'postgresql-x64-18' -ErrorAction Stop
        Write-Ok 'PostgreSQL service started.'
    } catch {
        Write-Warn2 'Could not start it automatically (administrator rights may be required).'
        Write-Warn2 'Start "postgresql-x64-18" from Services, then run this launcher again.'
    }
}

# --- Backend on 3001 -------------------------------------------------------
if (Test-PortListening 3001) {
    Write-Step '[SKIP] Port 3001 is already in use - reusing the running backend.'
} else {
    Write-Step '[START] Backend in a new window...'
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', 'npm run start:dev' -WorkingDirectory $backendDir
}

# --- Web on 3000 -----------------------------------------------------------
if (Test-PortListening 3000) {
    Write-Step '[SKIP] Port 3000 is already in use - reusing the running web app.'
} else {
    Write-Step '[START] Web in a new window...'
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', 'npm run dev' -WorkingDirectory $webDir
}

# --- Mobile / Expo ---------------------------------------------------------
if ($NoMobile) {
    Write-Step '[SKIP] Mobile window skipped.'
} elseif (Test-Path (Join-Path $mobileDir 'node_modules')) {
    Write-Step '[START] Mobile (Expo) in a new window...'
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/k', 'npm start' -WorkingDirectory $mobileDir
} else {
    Write-Step '[SKIP] Mobile dependencies are not installed.'
}

# --- Wait for the backend health endpoint ----------------------------------
Write-Step ''
Write-Step 'Waiting for the backend to answer /health ...'
$healthy = $false
for ($attempt = 1; $attempt -le 90; $attempt++) {
    try {
        $response = Invoke-WebRequest -Uri 'http://127.0.0.1:3001/health' -UseBasicParsing -TimeoutSec 2 -ErrorAction Stop
        if ($response.StatusCode -eq 200) { $healthy = $true; break }
    } catch { }
    Start-Sleep -Seconds 2
}

if (-not $healthy) {
    Write-Step ''
    Write-Warn2 'The backend did not answer within 180 seconds.'
    Write-Warn2 'Open the "AssetX Backend" window and read the first error message.'
    exit 1
}

Write-Ok 'Backend is healthy.'
Write-Ok 'Local data: 127.0.0.1:5432/assetx (your real inventory database).'
Write-Step ''

$phoneIp = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike '169.254*' -and $_.IPAddress -ne '127.0.0.1' -and $_.PrefixOrigin -ne 'WellKnown' } |
    Select-Object -First 1 -ExpandProperty IPAddress
if ($phoneIp) {
    Write-Step "Phone backend URL: http://${phoneIp}:3001"
    Write-Step ''
}

Write-Step 'Keep the service windows open while you work. Close this window anytime.'
if ($NoBrowser) {
    Write-Step '[SKIP] Browser not opened.'
} else {
    Start-Process 'http://localhost:3000'
}
exit 0
