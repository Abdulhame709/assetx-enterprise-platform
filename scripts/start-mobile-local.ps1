# AssetX - run the local system and the Expo mobile app on the same Wi-Fi.
#
# What it starts (each in its own PowerShell window):
#   1) Backend  on http://<PC-IP>:3001  (offline demo data or the local PostgreSQL DB)
#   2) Web      on http://<PC-IP>:3000  (optional)
#   3) Expo/Metro + the QR code used by Expo Go on the phone
#
# Examples:
#   powershell -ExecutionPolicy Bypass -File scripts\start-mobile-local.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\start-mobile-local.ps1 -Data postgres
#   powershell -ExecutionPolicy Bypass -File scripts\start-mobile-local.ps1 -Stop
param(
  [ValidateSet('offline', 'postgres')]
  [string]$Data = 'offline',
  [switch]$Tunnel,
  [switch]$NoWeb,
  [switch]$NoQr,
  [switch]$Stop,
  [string]$LanIp = '',
  [int]$BackendPort = 3001,
  [int]$WebPort = 3000,
  [int]$ExpoPort = 8081
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$backendDir = Join-Path $root 'backend'
$webDir = Join-Path $root 'web'
$mobileDir = Join-Path $root 'Mobile\AssetXMobile'

function Get-PortOwner([int]$Port) {
  $connections = Get-NetTCPConnection -State Listen -LocalPort $Port -ErrorAction SilentlyContinue
  return @($connections | Select-Object -ExpandProperty OwningProcess -Unique)
}

function Test-PortListening([int]$Port) {
  return ((Get-PortOwner $Port).Count -gt 0)
}

function Wait-Http([string]$Url, [int]$TimeoutSeconds) {
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  while ((Get-Date) -lt $deadline) {
    try {
      $response = Invoke-WebRequest -UseBasicParsing -Uri $Url -TimeoutSec 3
      if ($response.StatusCode -ge 200 -and $response.StatusCode -lt 500) { return $true }
    }
    catch { }
    Start-Sleep -Milliseconds 1000
  }
  return $false
}

function Get-LanAddresses {
  # Ignore VPN/virtual adapters: their IP is not reachable from a phone on the Wi-Fi.
  $virtualPattern = 'VPN|Tunnel|Xray|WireGuard|OpenVPN|Tailscale|ZeroTier|Virtual|VMware|Hyper-V|WSL|Loopback|Bluetooth|vEthernet|Docker|TAP|TUN|Radmin|Hamachi'
  $adapters = Get-NetAdapter -ErrorAction SilentlyContinue |
    Where-Object {
      $_.Status -eq 'Up' -and
      $_.Name -notmatch $virtualPattern -and
      $_.InterfaceDescription -notmatch $virtualPattern
    }

  $profiles = @{}
  foreach ($profile in (Get-NetConnectionProfile -ErrorAction SilentlyContinue)) {
    $profiles[$profile.InterfaceIndex] = $profile
  }
  $metrics = @{}
  foreach ($entry in (Get-NetIPInterface -AddressFamily IPv4 -ErrorAction SilentlyContinue)) {
    $metrics[$entry.InterfaceIndex] = $entry.InterfaceMetric
  }

  $result = @()
  foreach ($adapter in $adapters) {
    $address = Get-NetIPAddress -AddressFamily IPv4 -InterfaceIndex $adapter.InterfaceIndex -ErrorAction SilentlyContinue |
      Where-Object { $_.IPAddress -notmatch '^(127\.|169\.254\.)' } |
      Select-Object -First 1
    if (-not $address) { continue }

    $label = "$($adapter.Name) $($adapter.InterfaceDescription)"
    $profile = $profiles[$adapter.InterfaceIndex]
    $metric = 9999
    if ($metrics.ContainsKey($adapter.InterfaceIndex)) { $metric = $metrics[$adapter.InterfaceIndex] }
    $result += [pscustomobject]@{
      IP         = $address.IPAddress
      Alias      = $adapter.Name
      Wifi       = [bool]($label -match 'Wi-?Fi|Wireless|WLAN')
      Internet   = [bool]($profile -and $profile.IPv4Connectivity -eq 'Internet')
      Dhcp       = [bool]($address.PrefixOrigin -eq 'Dhcp')
      Metric     = $metric
    }
  }

  return @($result | Sort-Object `
    @{ Expression = 'Internet'; Descending = $true }, `
    @{ Expression = 'Wifi'; Descending = $true }, `
    @{ Expression = 'Dhcp'; Descending = $true }, `
    @{ Expression = 'Metric'; Descending = $false })
}

function Get-LanIp([object[]]$Addresses) {
  if ($Addresses.Count -eq 0) { return $null }
  return $Addresses[0].IP
}

if ($Stop) {
  Write-Host 'Stopping AssetX local processes ...' -ForegroundColor Cyan
  foreach ($port in @($BackendPort, $WebPort, $ExpoPort)) {
    foreach ($processId in (Get-PortOwner $port)) {
      Stop-Process -Id $processId -Force -ErrorAction SilentlyContinue
      Write-Host "  stopped port $port (PID $processId)"
    }
  }
  Write-Host 'Done.' -ForegroundColor Green
  return
}

$ip = Get-LanIp
if (-not $ip) {
  throw 'No LAN IPv4 address was found. Connect the PC to Wi-Fi/Ethernet first.'
}

$backendUrl = "http://${ip}:$BackendPort"
$webUrl = "http://${ip}:$WebPort"
$expoUrl = "exp://${ip}:$ExpoPort"
$cors = "http://localhost:3000,http://${ip}:3000,http://localhost:8081,http://${ip}:8081"

Write-Host ''
Write-Host '  AssetX local + mobile' -ForegroundColor Cyan
Write-Host '  =====================' -ForegroundColor Cyan
Write-Host "  PC LAN IP : $ip"
Write-Host "  Backend   : $backendUrl"
if (-not $NoWeb) { Write-Host "  Web       : $webUrl" }
Write-Host "  Expo QR   : $expoUrl"
if ($Data -eq 'offline') {
  Write-Host '  Login     : admin / AdminPass123  (offline demo data)' -ForegroundColor Yellow
}
else {
  Write-Host '  Login     : your existing local PostgreSQL credentials' -ForegroundColor Yellow
}
Write-Host ''

# ---------------------------------------------------------------- 1) backend
if (Test-PortListening $BackendPort) {
  if (Wait-Http "http://127.0.0.1:$BackendPort/health" 5) {
    Write-Host "[backend] already running on port $BackendPort - reusing it." -ForegroundColor DarkGray
  }
  else {
    throw "Port $BackendPort is already in use but /health did not answer. Stop that process or pass -BackendPort <other>."
  }
}
else {
  $npmScript = if ($Data -eq 'offline') { 'dev:offline' } else { 'start:dev' }
  $backendCommand = "`$Host.UI.RawUI.WindowTitle='AssetX Backend'; " +
    "`$env:PORT='$BackendPort'; `$env:CORS_ORIGIN='$cors'; " +
    "Set-Location -LiteralPath '$backendDir'; npm run $npmScript"
  Start-Process powershell -ArgumentList @('-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $backendCommand) | Out-Null
  Write-Host "[backend] starting (npm run $npmScript) ..." -ForegroundColor DarkGray
  if (-not (Wait-Http "http://127.0.0.1:$BackendPort/health" 120)) {
    throw 'Backend did not become healthy within 120 seconds. Read the new "AssetX Backend" window.'
  }
  Write-Host '[backend] healthy.' -ForegroundColor Green
}

$lanReachable = $false
try {
  Invoke-WebRequest -UseBasicParsing -Uri "http://${ip}:$BackendPort/health" -TimeoutSec 5 | Out-Null
  $lanReachable = $true
}
catch { }
if (-not $lanReachable) {
  Write-Host "[backend] warning: $backendUrl did not answer from the LAN IP. Windows Firewall may block Node.js." -ForegroundColor Yellow
  Write-Host '          Allow it on the Private network, or run as admin:' -ForegroundColor Yellow
  Write-Host "          New-NetFirewallRule -DisplayName 'AssetX Local' -Direction Inbound -Protocol TCP -LocalPort $BackendPort,$WebPort,$ExpoPort -Action Allow -Profile Private" -ForegroundColor Yellow
}

# ---------------------------------------------------------------- 2) web
if (-not $NoWeb) {
  if (Test-PortListening $WebPort) {
    if (Wait-Http "http://127.0.0.1:$WebPort/login" 5) {
      Write-Host "[web] already running on port $WebPort - reusing it." -ForegroundColor DarkGray
    }
    else {
      Write-Host "[web] port $WebPort is in use by an unknown process - skipping the web app." -ForegroundColor Yellow
    }
  }
  else {
    $webCommand = "`$Host.UI.RawUI.WindowTitle='AssetX Web'; " +
      "`$env:API_PROXY_TARGET='http://127.0.0.1:$BackendPort'; " +
      "Set-Location -LiteralPath '$webDir'; npx next dev -H 0.0.0.0 -p $WebPort"
    Start-Process powershell -ArgumentList @('-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $webCommand) | Out-Null
    Write-Host '[web] starting ...' -ForegroundColor DarkGray
    if (Wait-Http "http://127.0.0.1:$WebPort/login" 120) { Write-Host '[web] ready.' -ForegroundColor Green }
    else { Write-Host '[web] did not answer yet; check the "AssetX Web" window.' -ForegroundColor Yellow }
  }
}

# ---------------------------------------------------------------- 3) Expo
if (-not (Test-Path (Join-Path $mobileDir 'node_modules'))) {
  Write-Host '[mobile] installing dependencies with pnpm ...' -ForegroundColor DarkGray
  Push-Location $mobileDir
  try { pnpm install } finally { Pop-Location }
}

$hostFlag = if ($Tunnel) { '--tunnel' } else { '--lan' }
$expoCommand = "`$Host.UI.RawUI.WindowTitle='AssetX Mobile - Expo'; " +
  "`$env:REACT_NATIVE_PACKAGER_HOSTNAME='$ip'; " +
  "Set-Location -LiteralPath '$mobileDir'; pnpm exec expo start $hostFlag --port $ExpoPort"
Start-Process powershell -ArgumentList @('-NoExit', '-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', $expoCommand) | Out-Null
Write-Host '[mobile] Expo starting - the QR code is in the "AssetX Mobile - Expo" window.' -ForegroundColor DarkGray

if ($Tunnel) {
  Write-Host '[mobile] tunnel mode: wait for the ngrok URL and scan the QR shown by Expo.' -ForegroundColor Yellow
}
else {
  $ready = $false
  for ($i = 0; $i -lt 90; $i++) {
    if (Test-PortListening $ExpoPort) { $ready = $true; break }
    Start-Sleep -Milliseconds 1000
  }

  if (-not $NoQr) {
    if ($ready) {
      $qrPath = Join-Path $env:TEMP 'assetx-expo-qr.png'
      Push-Location $mobileDir
      try {
        & node -e "require('qrcode').toFile(process.argv[1], process.argv[2], { width: 512, margin: 1 }).then(() => process.exit(0)).catch(() => process.exit(1))" $qrPath $expoUrl
      }
      finally { Pop-Location }
      if ((Test-Path $qrPath) -and $LASTEXITCODE -eq 0) {
        Start-Process $qrPath
        Write-Host "[mobile] QR image opened: $qrPath" -ForegroundColor Green
      }
    }
    else {
      Write-Host "[mobile] port $ExpoPort did not open yet; use the QR shown in the Expo window." -ForegroundColor Yellow
    }
  }
}

Write-Host ''
Write-Host '  Next steps on the phone' -ForegroundColor Cyan
Write-Host '  1. Install "Expo Go" from Google Play or the App Store.'
Write-Host '  2. Put the phone on the SAME Wi-Fi as this PC.'
Write-Host "  3. Scan the QR code with Expo Go (or open $expoUrl)."
Write-Host "  4. In the app login screen, set Backend to: $backendUrl"
if ($Data -eq 'offline') {
  Write-Host '  5. Sign in with admin / AdminPass123.'
}
else {
  Write-Host '  5. Sign in with your local PostgreSQL account.'
}
Write-Host ''
Write-Host "  Stop everything later with: powershell -ExecutionPolicy Bypass -File scripts\start-mobile-local.ps1 -Stop" -ForegroundColor DarkGray
