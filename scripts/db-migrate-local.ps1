# AssetX - apply every pending local database migration in order.
#
# Why this exists: the local PostgreSQL database is updated by ad-hoc scripts
# (db-update-local.ps1, db-apply-017.ps1, ...). When a newer migration is not
# applied, endpoints that use its columns fail with 500 (for example the
# field-inventory plan list after migration 026).
#
# This script reads db/migrations/*.sql, compares them with public.schema_migrations,
# backs the database up, then applies each missing file in its own transaction.
# It is idempotent: already recorded versions are skipped.
#
# The Windows login for assetx_migrator can be stored in
# %APPDATA%\postgresql\pgpass.conf (see db-backup-setup.ps1), then pass
# -UseConfiguredLogin to run without a password prompt.
#
# Examples:
#   powershell -ExecutionPolicy Bypass -File scripts\db-migrate-local.ps1 -ListOnly -UseConfiguredLogin
#   powershell -ExecutionPolicy Bypass -File scripts\db-migrate-local.ps1 -UseConfiguredLogin
param(
  [switch]$UseConfiguredLogin,
  [switch]$SkipBackup,
  [switch]$ListOnly,
  [string]$Database = 'assetx',
  [string]$PgBin = 'C:\Program Files\PostgreSQL\18\bin'
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$migrationsDir = Join-Path $root 'db\migrations'
$backupDir = Join-Path $env:USERPROFILE 'Documents\assetx-backups'
$stamp = Get-Date -Format 'yyyyMMdd-HHmmss'
$connection = @('-h', '127.0.0.1', '-p', '5432', '-U', 'assetx_migrator', '-d', $Database, '--no-password')

foreach ($tool in @('psql.exe', 'pg_dump.exe', 'pg_restore.exe')) {
  if (-not (Test-Path (Join-Path $PgBin $tool))) { throw "PostgreSQL tool missing: $tool" }
}
if (-not (Test-Path $migrationsDir)) { throw "Migrations directory missing: $migrationsDir" }

$files = Get-ChildItem -LiteralPath $migrationsDir -Filter '*.sql' |
  Where-Object { $_.Name -match '^\d+_.+\.sql$' } |
  Sort-Object Name

$previousPassword = $env:PGPASSWORD
$previousEncoding = $env:PGCLIENTENCODING
$previousTimeout = $env:PGCONNECT_TIMEOUT
$secure = $null
try {
  $env:PGCONNECT_TIMEOUT = '10'
  $env:PGCLIENTENCODING = 'UTF8'

  if (-not $UseConfiguredLogin) {
    $secure = Read-Host 'Password of assetx_migrator' -AsSecureString
    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
    try {
      $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
    }
    finally {
      [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
    }
  }

  $identity = & "$PgBin\psql.exe" @connection -XAt -v ON_ERROR_STOP=1 `
    -c "SELECT current_user || '|' || current_database();"
  if ($LASTEXITCODE -ne 0 -or "$identity".Trim() -ne "assetx_migrator|$Database") {
    throw 'Cannot confirm the expected local maintenance connection - nothing was changed.'
  }

  $appliedRaw = & "$PgBin\psql.exe" @connection -XAt -v ON_ERROR_STOP=1 `
    -c 'SELECT version FROM public.schema_migrations ORDER BY version;'
  if ($LASTEXITCODE -ne 0) { throw 'Could not read schema_migrations - nothing was changed.' }

  $applied = @{}
  foreach ($line in @($appliedRaw)) {
    $version = "$line".Trim()
    if ($version) { $applied[$version] = $true }
  }

  $pending = @($files | Where-Object { -not $applied.ContainsKey($_.Name) })
  if ($pending.Count -eq 0) {
    Write-Host "DONE - no pending migrations; $Database is up to date ($($files.Count) files)." -ForegroundColor Green
    return
  }

  Write-Host "Pending migrations for ${Database} ($($pending.Count)):"
  foreach ($file in $pending) { Write-Host "  - $($file.Name)" }
  if ($ListOnly) { return }

  if (-not $SkipBackup) {
    New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
    $dump = Join-Path $backupDir "assetx-before-migrate-$stamp.dump"
    if (Test-Path $dump) { throw 'Backup path already exists - refusing to overwrite it.' }

    Write-Host "1/3 Backing up $Database to $dump ..."
    & "$PgBin\pg_dump.exe" @connection --format=custom --lock-wait-timeout=10s -f $dump
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path $dump) -or (Get-Item $dump).Length -lt 1000) {
      throw 'Backup failed - no migration was attempted.'
    }
    & "$PgBin\pg_restore.exe" --no-owner --exit-on-error --file=- $dump | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Backup could not be read back - no migration was attempted.' }
    Write-Host "    Backup verified: $([math]::Round((Get-Item $dump).Length / 1KB)) KB"
  }
  else {
    Write-Host '1/3 Backup skipped (-SkipBackup).'
  }

  Write-Host '2/3 Applying pending migrations in order ...'
  foreach ($file in $pending) {
    & "$PgBin\psql.exe" @connection -X -v ON_ERROR_STOP=1 --single-transaction `
      -c "SET LOCAL lock_timeout = '10s'; SET LOCAL statement_timeout = '300s';" `
      -f $file.FullName `
      -c "INSERT INTO public.schema_migrations (version) VALUES ('$($file.Name)') ON CONFLICT DO NOTHING;"
    if ($LASTEXITCODE -ne 0) {
      throw "Migration failed and was rolled back: $($file.Name). Inspect the database before retrying; the backup is preserved."
    }
    Write-Host "    applied $($file.Name)"
  }

  Write-Host '3/3 Verifying migration history ...'
  $versionList = (($pending | ForEach-Object { $_.Name }) -join "','")
  $recorded = & "$PgBin\psql.exe" @connection -XAt -v ON_ERROR_STOP=1 `
    -c "SELECT count(*) FROM public.schema_migrations WHERE version = ANY(ARRAY['$versionList']);"
  if ($LASTEXITCODE -ne 0 -or "$recorded".Trim() -ne "$($pending.Count)") {
    throw 'Verification failed: not every pending migration is recorded.'
  }

  Write-Host "DONE - $($pending.Count) migration(s) applied to $Database." -ForegroundColor Green
}
finally {
  if (-not $UseConfiguredLogin) { $env:PGPASSWORD = $previousPassword }
  $env:PGCLIENTENCODING = $previousEncoding
  $env:PGCONNECT_TIMEOUT = $previousTimeout
  if ($null -ne $secure) { $secure.Dispose() }
}
