// Database backup/PITR posture check.
//
// It never changes anything: it only reads settings and archive statistics so an
// operator can prove whether the database behind DATABASE_URL can be restored to
// a point in time. Run it from the backend directory:
//
//   node scripts/backup-posture.js
//
// Exit codes: 0 = ready/confirmed, 2 = provider-managed but not confirmed,
//             1 = not ready (self-hosted settings missing).
//
// For a managed provider (Neon/Supabase/RDS), confirm PITR in the provider
// console and re-run with PITR_CONFIRMED=1. For self-hosted PostgreSQL, PITR is
// ready only when wal_level is replica/logical, archive_mode is on and
// archive_command has actually archived at least one WAL segment.
const { Client } = require('pg');
const { lookup } = require('node:dns/promises');

function providerOf(hostname) {
  if (/(^|\.)neon\.tech$/i.test(hostname)) return 'neon';
  if (/(^|\.)supabase\.co$/i.test(hostname)) return 'supabase';
  if (/\.rds\.amazonaws\.com$/i.test(hostname)) return 'aws-rds';
  if (/\.azure\.com$/i.test(hostname)) return 'azure';
  if (/\.googleusercontent\.com$/i.test(hostname) || /cloudsql/i.test(hostname)) return 'gcp-cloud-sql';
  return 'self-hosted';
}

async function setting(client, name) {
  const { rows } = await client.query('SELECT setting, unit FROM pg_settings WHERE name = $1', [name]);
  return rows[0] ? `${rows[0].setting}${rows[0].unit ? ` ${rows[0].unit}` : ''}` : null;
}

async function main() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    console.error('DATABASE_URL is required.');
    process.exit(2);
  }

  const parsed = new URL(databaseUrl);
  const host = parsed.hostname;
  const provider = providerOf(host);

  // Some corporate/DNS setups resolve a managed database to IPv6 first and the
  // route is unavailable. DATABASE_FORCE_IPV4=1 pins the IPv4 address while
  // keeping certificate hostname verification (servername) intact.
  let connection = { connectionString: databaseUrl, connectionTimeoutMillis: 15000 };
  if (process.env.DATABASE_FORCE_IPV4 === '1') {
    const { address } = await lookup(host, { family: 4 });
    connection = {
      host: address,
      port: Number(parsed.port || 5432),
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, '') || 'postgres',
      ssl: { servername: host, rejectUnauthorized: true },
      connectionTimeoutMillis: 15000,
    };
  }
  const client = new Client(connection);
  client.on('error', () => undefined);
  await client.connect();

  try {
    const version = (await client.query('SHOW server_version')).rows[0].server_version;
    const walLevel = await setting(client, 'wal_level');
    const archiveMode = await setting(client, 'archive_mode');
    const archiveCommand = await setting(client, 'archive_command');
    const dataChecksums = await setting(client, 'data_checksums');
    const inRecovery = (await client.query('SELECT pg_is_in_recovery() AS value')).rows[0].value;
    const tls = (await client.query(
      'SELECT COALESCE(bool_or(ssl), false) AS value FROM pg_stat_ssl WHERE pid = pg_backend_pid()',
    )).rows[0].value;

    let archiver = null;
    try {
      archiver = (await client.query(
        `SELECT archived_count, failed_count, last_archived_time, last_failed_time
           FROM pg_stat_archiver`,
      )).rows[0] ?? null;
    } catch {
      archiver = null;
    }

    const managed = provider !== 'self-hosted';
    const confirmed = process.env.PITR_CONFIRMED === '1';
    const walReady = walLevel === 'replica' || walLevel === 'logical';
    const archiveReady = archiveMode === 'on' || archiveMode === 'always';
    const archivedOnce = Number(archiver?.archived_count ?? 0) > 0;
    const selfHostedReady = walReady && archiveReady && archivedOnce;

    let status;
    if (managed) status = confirmed ? 'ready' : 'unverified';
    else status = selfHostedReady ? 'ready' : 'not-ready';

    const report = {
      provider,
      host,
      server_version: version,
      tls,
      in_recovery: inRecovery,
      wal_level: walLevel,
      archive_mode: archiveMode,
      archive_command: archiveCommand === ' (disabled)' || archiveCommand === '(disabled)' ? null : archiveCommand,
      archiver,
      data_checksums: dataChecksums,
      provider_managed: managed,
      pitr_confirmed_by_operator: confirmed,
      pitr_ready: status === 'ready',
      status,
      note: managed
        ? 'Managed providers expose PITR through their console/API, not PostgreSQL settings. Confirm the paid plan and retention window, then set PITR_CONFIRMED=1.'
        : 'Self-hosted PITR needs wal_level=replica/logical, archive_mode=on, a working archive_command, and at least one archived WAL segment.',
    };
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = status === 'ready' ? 0 : status === 'unverified' ? 2 : 1;
  } finally {
    await client.end();
  }
}

main().catch((error) => {
  console.error('BACKUP_POSTURE_FAILED: ' + (error instanceof Error ? error.message : String(error)));
  process.exitCode = 1;
});
