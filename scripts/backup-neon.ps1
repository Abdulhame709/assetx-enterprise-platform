# AssetX - on-demand backup of the production Neon database.
# It does NOT run daily. Use it when you start a work session, or let the
# optional Windows task run it at most once every 6 days.
#
#   powershell -File scripts\backup-neon.ps1
#   powershell -File scripts\backup-neon.ps1 -MinAgeDays 6
#
# The connection string is read from %USERPROFILE%\.assetx\neon-url.txt
# (or the ASSETX_NEON_URL environment variable). It is never written to the repo.
param(
  [int]$Keep = 0,
  [int]$MinAgeDays = 0,
  [string]$BackupDir = '',
  [string]$ConfigPath = '',
  [switch]$Force
)
$ErrorActionPreference = 'Stop'

# Folder, retention and the on/off flag are written by the web settings screen.
if (-not $ConfigPath) {
  $ConfigPath = $env:ASSETX_BACKUP_CONFIG
  if (-not $ConfigPath) { $ConfigPath = Join-Path $env:USERPROFILE '.assetx\backup.json' }
}
$config = $null
if (Test-Path $ConfigPath) {
  try { $config = Get-Content -Path $ConfigPath -Raw -Encoding UTF8 | ConvertFrom-Json } catch { $config = $null }
}
if (-not $BackupDir) {
  if ($config -and $config.cloud -and $config.cloud.folder) { $BackupDir = [string]$config.cloud.folder }
  else { $BackupDir = Join-Path $env:USERPROFILE 'Documents\assetx-backups\neon' }
}
if ($Keep -le 0) {
  if ($config -and $config.cloud -and $config.cloud.keep) { $Keep = [int]$config.cloud.keep }
  else { $Keep = 10 }
}
$logDir    = Split-Path -Parent $ConfigPath
$logFile   = Join-Path $logDir 'backup.log'
New-Item -ItemType Directory -Force -Path $BackupDir | Out-Null
New-Item -ItemType Directory -Force -Path $logDir | Out-Null

function Write-Log([string]$message) {
  $line = '{0}  {1}' -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $message
  Add-Content -Path $logFile -Value $line
  Write-Host $line
}

if (-not $Force -and $config -and $config.cloud -and $config.cloud.enabled -eq $false) {
  Write-Log 'SKIP  cloud backups are disabled in settings'
  exit 0
}

$urlFile = Join-Path $env:USERPROFILE '.assetx\neon-url.txt'
$url = $env:ASSETX_NEON_URL
if (-not $url) {
  if (-not (Test-Path $urlFile)) { throw "Neon connection file not found: $urlFile" }
  $url = (Get-Content $urlFile -Raw).Trim()
}
if (-not $url) { throw 'The Neon connection string is empty.' }

$uri  = [uri]$url
$user = [uri]::UnescapeDataString($uri.UserInfo.Split(':')[0])
$pass = [uri]::UnescapeDataString($uri.UserInfo.Split(':')[1])
$db   = $uri.AbsolutePath.TrimStart('/')
$port = if ($uri.Port -gt 0) { $uri.Port } else { 5432 }
if (-not $user -or -not $pass -or -not $db) { throw 'The Neon connection string is incomplete.' }

$pgRoot = 'C:\Program Files\PostgreSQL'
$pgBin = Get-ChildItem $pgRoot -Directory -ErrorAction Stop |
  Where-Object { Test-Path (Join-Path $_.FullName 'bin\pg_dump.exe') } |
  Sort-Object { [int]($_.Name -replace '\D', '0') } -Descending |
  Select-Object -First 1 | ForEach-Object { Join-Path $_.FullName 'bin' }
if (-not $pgBin) { throw 'PostgreSQL tools (pg_dump.exe) were not found.' }

$latest = Get-ChildItem $backupDir -Filter 'assetx-neon-*.dump' -ErrorAction SilentlyContinue |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $Force -and $MinAgeDays -gt 0 -and $latest -and ((Get-Date) - $latest.LastWriteTime).TotalDays -lt $MinAgeDays) {
  Write-Log "SKIP  last backup is $([math]::Round(((Get-Date) - $latest.LastWriteTime).TotalDays, 1)) days old: $($latest.Name)"
  exit 0
}

$stamp = Get-Date -Format 'yyyyMMdd-HHmm'
$dump  = Join-Path $backupDir ("assetx-neon-{0}.dump" -f $stamp)
$tmp   = "$dump.partial"
Remove-Item $tmp -ErrorAction SilentlyContinue

try {
  $ipv4 = [System.Net.Dns]::GetHostAddresses($uri.Host) |
    Where-Object { $_.AddressFamily -eq 'InterNetwork' } |
    Select-Object -First 1
  if (-not $ipv4) { throw 'No IPv4 address was found for the Neon host.' }

  $env:PGPASSWORD = $pass
  $env:PGHOSTADDR = $ipv4.IPAddressToString
  $env:PGSSLMODE  = 'require'
  & "$pgBin\pg_dump.exe" -h $uri.Host -p $port -U $user -d $db --no-owner -Fc -f $tmp
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $tmp)) { throw 'pg_dump failed.' }

  $toc = & "$pgBin\pg_restore.exe" --list $tmp
  if ($LASTEXITCODE -ne 0) { throw 'The new backup is not readable.' }
  $tables = @($toc | Where-Object { $_ -match 'TABLE DATA public ' }).Count
  if ($tables -lt 10) { throw 'The new backup is missing core tables.' }
  if ((Get-Item $tmp).Length -lt 10000) { throw 'The new backup is suspiciously small.' }

  Move-Item -Force $tmp $dump
  $kb = [math]::Round((Get-Item $dump).Length / 1KB)
  Write-Log "OK    $([System.IO.Path]::GetFileName($dump)) ($kb KB, $tables tables)"

  Get-ChildItem $backupDir -Filter 'assetx-neon-????????-????.dump' |
    Sort-Object Name -Descending | Select-Object -Skip $Keep |
    ForEach-Object { Remove-Item $_.FullName; Write-Log "PRUNE $($_.Name)" }
  exit 0
}
catch {
  Remove-Item $tmp -ErrorAction SilentlyContinue
  Write-Log "FAIL  $($_.Exception.Message)"
  exit 1
}
finally {
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  Remove-Item Env:PGHOSTADDR -ErrorAction SilentlyContinue
  Remove-Item Env:PGSSLMODE -ErrorAction SilentlyContinue
}
