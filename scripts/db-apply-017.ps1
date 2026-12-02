# AssetX - local database update: backup first, then apply migration 017 (performance indexes only).
# Use -UseConfiguredLogin when PostgreSQL authentication is already configured; otherwise prompts securely.
# Safe to run twice: every index uses IF NOT EXISTS, and no application data is changed.
param([switch]$UseConfiguredLogin)

$ErrorActionPreference = 'Stop'
$pgBin   = 'C:\Program Files\PostgreSQL\18\bin'
$root    = Split-Path -Parent $PSScriptRoot
$backup  = Join-Path $root 'tools\db-cleanup\out'
$stamp   = Get-Date -Format 'yyyyMMdd-HHmmss-fff'
$dump    = Join-Path $backup "assetx-before-017-$stamp.dump"
$migration = Join-Path $root 'db\migrations\017_production_indexes.sql'
$connection = @('-h', '127.0.0.1', '-p', '5432', '-U', 'assetx_migrator', '-d', 'assetx', '--no-password')

foreach ($tool in @('psql.exe', 'pg_dump.exe', 'pg_restore.exe')) {
  if (-not (Test-Path (Join-Path $pgBin $tool))) { throw "PostgreSQL tool missing: $tool" }
}
if (-not (Test-Path $migration)) { throw 'Migration 017 file is missing.' }
New-Item -ItemType Directory -Force -Path $backup | Out-Null
if (Test-Path $dump) { throw 'Backup path already exists - refusing to overwrite it.' }

$verifySql = @'
DO $verify$
DECLARE
  valid_indexes integer;
BEGIN
  WITH expected(index_name, table_name) AS (
    VALUES
      ('idx_assets_tenant_name', 'assets'),
      ('idx_assets_tenant_status', 'assets'),
      ('idx_assets_tenant_location', 'assets'),
      ('idx_assets_tenant_category', 'assets'),
      ('idx_assets_tenant_employee', 'assets'),
      ('idx_movements_tenant_created', 'asset_movements'),
      ('idx_movements_asset_created', 'asset_movements'),
      ('idx_audit_events_tenant_created', 'audit_events'),
      ('idx_audit_events_tenant_entity', 'audit_events'),
      ('idx_notifications_tenant_user_created', 'notifications')
  )
  SELECT count(*) INTO valid_indexes
  FROM expected e
  JOIN pg_catalog.pg_class c ON c.relname = e.index_name
  JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
  JOIN pg_catalog.pg_index i ON i.indexrelid = c.oid
    AND i.indrelid = pg_catalog.to_regclass('public.' || e.table_name)
  WHERE i.indisvalid AND i.indisready;

  IF valid_indexes <> 10 THEN
    RAISE EXCEPTION 'Expected 10 valid indexes on their intended tables; found %', valid_indexes;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.schema_migrations WHERE version = '017_production_indexes.sql'
  ) THEN
    RAISE EXCEPTION 'Migration 017 is missing from the migration history';
  END IF;
END;
$verify$;
'@

$previousPassword = $env:PGPASSWORD
$previousTimeout = $env:PGCONNECT_TIMEOUT
$secure = $null
try {
  $env:PGCONNECT_TIMEOUT = '10'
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

  $identity = & "$pgBin\psql.exe" @connection -XAt -v ON_ERROR_STOP=1 `
    -c "SELECT current_user || '|' || current_database();"
  if ($LASTEXITCODE -ne 0 -or "$identity".Trim() -ne 'assetx_migrator|assetx') {
    throw 'Cannot confirm the expected local maintenance connection - nothing was changed.'
  }

  Write-Host '1/3 Backing up database assetx ...'
  & "$pgBin\pg_dump.exe" @connection --format=custom --lock-wait-timeout=10s -f $dump
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $dump) -or (Get-Item $dump).Length -lt 10000) {
    throw 'Backup failed - no migration was attempted.'
  }
  & "$pgBin\pg_restore.exe" --no-owner --exit-on-error --file=- $dump | Out-Null
  if ($LASTEXITCODE -ne 0) { throw 'Backup could not be fully read - no migration was attempted.' }
  Write-Host "    Backup verified readable: $dump ($([math]::Round((Get-Item $dump).Length/1KB)) KB)"
  Write-Host "    SHA256: $((Get-FileHash -Algorithm SHA256 -LiteralPath $dump).Hash)"

  Write-Host '2/3 Applying migration 017 and checking all 10 indexes in one transaction ...'
  & "$pgBin\psql.exe" @connection -X -v ON_ERROR_STOP=1 --single-transaction `
    -c "SET LOCAL lock_timeout = '10s'; SET LOCAL statement_timeout = '120s'; SET LOCAL search_path = pg_catalog, public;" `
    -f $migration `
    -c "INSERT INTO public.schema_migrations (version) VALUES ('017_production_indexes.sql') ON CONFLICT DO NOTHING;" `
    -c $verifySql
  if ($LASTEXITCODE -ne 0) {
    throw 'Migration did not finish cleanly. Inspect the database before retrying; the backup is preserved.'
  }

  Write-Host '3/3 Verifying the committed indexes and migration history ...'
  & "$pgBin\psql.exe" @connection -X -v ON_ERROR_STOP=1 -c $verifySql `
    -c "SELECT version, applied_at FROM public.schema_migrations WHERE version = '017_production_indexes.sql';"
  if ($LASTEXITCODE -ne 0) {
    throw 'Post-migration verification failed. Do not assume the update is complete; the backup is preserved.'
  }
  Write-Host 'DONE - migration 017 recorded and all 10 indexes valid on the local database.' -ForegroundColor Green
}
finally {
  if (-not $UseConfiguredLogin) { $env:PGPASSWORD = $previousPassword }
  $env:PGCONNECT_TIMEOUT = $previousTimeout
  if ($null -ne $secure) { $secure.Dispose() }
}
