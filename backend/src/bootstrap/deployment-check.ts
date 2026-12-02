import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkServerIdentity, TLSSocket } from 'node:tls';
import { Client } from 'pg';
import { assertProductionDatabaseTls } from './production-config';

class DeploymentCheckError extends Error {}

/** Exact index shapes installed by 017; names alone can hide a failed/wrong index build. */
export const PRODUCTION_INDEXES = [
  { name: 'idx_assets_tenant_name', table: 'assets', columns: ['tenant_id', 'name'], active: true },
  { name: 'idx_assets_tenant_status', table: 'assets', columns: ['tenant_id', 'status_id'], active: true },
  { name: 'idx_assets_tenant_location', table: 'assets', columns: ['tenant_id', 'location_id'], active: true },
  { name: 'idx_assets_tenant_category', table: 'assets', columns: ['tenant_id', 'category_id'], active: true },
  { name: 'idx_assets_tenant_employee', table: 'assets', columns: ['tenant_id', 'employee_id'], active: true },
  { name: 'idx_movements_tenant_created', table: 'asset_movements', columns: ['tenant_id', 'created_at'] },
  { name: 'idx_movements_asset_created', table: 'asset_movements', columns: ['asset_id', 'created_at'] },
  { name: 'idx_audit_events_tenant_created', table: 'audit_events', columns: ['tenant_id', 'created_at'] },
  { name: 'idx_audit_events_tenant_entity', table: 'audit_events', columns: ['tenant_id', 'table_name', 'record_id', 'created_at'] },
  { name: 'idx_notifications_tenant_user_created', table: 'notifications', columns: ['tenant_id', 'user_id', 'created_at'] },
] as const;

interface RoleState {
  current_role: string;
  session_role: string;
  runtime_login: boolean;
  authenticated_exists: boolean;
  authenticated_login: boolean | null;
  authenticated_member: boolean;
  authenticated_usage: boolean;
  migrator_exists: boolean;
  migrator_member: boolean;
  row_security_enabled: boolean;
}

interface Capabilities {
  privileged_role: boolean;
  database_owner: boolean;
  schema_owner: boolean;
  relation_owner: boolean;
  other_object_owner: boolean;
  database_create: boolean;
  database_temp: boolean;
  schema_create: boolean;
  table_trigger: boolean;
  role_admin_option: boolean;
}

interface IndexState {
  name: string;
  table_name: string;
  valid: boolean;
  ready: boolean;
  access_method: string;
  columns: string[];
  descending: boolean[];
  predicate: string | null;
  no_expressions: boolean;
}

export function expectedMigrationFiles(
  directory = resolve(__dirname, '../../../db/migrations'),
): string[] {
  try {
    const files = readdirSync(directory).filter((file) => /^\d+_.+\.sql$/.test(file)).sort();
    if (!files.length) throw new Error('empty migrations');
    return files;
  } catch {
    throw new DeploymentCheckError('DEPLOYMENT_CHECK_MIGRATION_FILES_UNAVAILABLE');
  }
}

/** Verify the negotiated socket as well as the URL policy, including hostname/IP identity. */
export function assertVerifiedClientTls(
  client: Pick<Client, 'connection' | 'host'>,
  environment: NodeJS.ProcessEnv = process.env,
): void {
  if (environment.NODE_ENV !== 'production') return;
  try {
    const stream = client.connection.stream as TLSSocket;
    if (stream.encrypted !== true || stream.authorized !== true ||
        typeof stream.getPeerCertificate !== 'function' ||
        checkServerIdentity(client.host, stream.getPeerCertificate())) {
      throw new Error('unverified TLS');
    }
  } catch {
    throw new DeploymentCheckError('DEPLOYMENT_CHECK_VERIFIED_TLS_REQUIRED');
  }
}

/**
 * Catalog reads only, with runtime credentials. No trial CREATE/ALTER/SET ROLE,
 * pg_authid/password access or owner grants. Membership checks include roles the
 * runtime could SET ROLE into, not merely privileges inherited by default.
 * This cannot prove arbitrary SECURITY DEFINER bodies/extension code are safe;
 * those routines and external database access policy need an operator review.
 */
export async function checkDeployment(
  client: Pick<Client, 'query'>,
  migrations: readonly string[],
  migratorRole: string,
  environment: NodeJS.ProcessEnv = process.env,
): Promise<void> {
  if (!migrations.length) throw new DeploymentCheckError('DEPLOYMENT_CHECK_MIGRATION_FILES_UNAVAILABLE');
  if (!migratorRole.trim()) throw new DeploymentCheckError('DB_MIGRATOR_ROLE_REQUIRED');
  let transactionOpen = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    transactionOpen = true;
    const roles = await client.query<RoleState>(
      `SELECT current_user::text AS current_role, session_user::text AS session_role,
              runtime.rolcanlogin AS runtime_login,
              authenticated.oid IS NOT NULL AS authenticated_exists,
              authenticated.rolcanlogin AS authenticated_login,
              CASE WHEN authenticated.oid IS NULL THEN false
                   ELSE pg_catalog.pg_has_role(runtime.oid, authenticated.oid, 'MEMBER') END AS authenticated_member,
              CASE WHEN authenticated.oid IS NULL THEN false
                   ELSE pg_catalog.pg_has_role(runtime.oid, authenticated.oid, 'USAGE') END AS authenticated_usage,
              migrator.oid IS NOT NULL AS migrator_exists,
              CASE WHEN migrator.oid IS NULL THEN false
                   ELSE pg_catalog.pg_has_role(runtime.oid, migrator.oid, 'MEMBER') END AS migrator_member,
              pg_catalog.current_setting('row_security') = 'on' AS row_security_enabled
         FROM pg_catalog.pg_roles runtime
         LEFT JOIN pg_catalog.pg_roles authenticated ON authenticated.rolname = 'authenticated'
         LEFT JOIN pg_catalog.pg_roles migrator ON migrator.rolname = $1
        WHERE runtime.rolname = current_user`,
      [migratorRole],
    );
    const role = roles.rows[0];
    if (!role || !role.runtime_login || role.current_role !== role.session_role || !role.row_security_enabled) {
      throw new DeploymentCheckError('DEPLOYMENT_CHECK_DIRECT_RUNTIME_LOGIN_REQUIRED');
    }
    if (!role.authenticated_exists || role.authenticated_login !== false ||
        !role.authenticated_member || !role.authenticated_usage) {
      throw new DeploymentCheckError('DEPLOYMENT_CHECK_AUTHENTICATED_NOLOGIN_MEMBERSHIP_REQUIRED');
    }
    if (!role.migrator_exists || role.migrator_member) {
      throw new DeploymentCheckError('DEPLOYMENT_CHECK_MIGRATOR_SEPARATION_REQUIRED');
    }

    const capabilities = await client.query<Capabilities>(
      `WITH reachable AS (
         SELECT * FROM pg_catalog.pg_roles WHERE pg_catalog.pg_has_role(oid, 'MEMBER')
       ), application_schemas AS (
         SELECT oid, nspowner FROM pg_catalog.pg_namespace
          WHERE nspname <> 'information_schema' AND nspname !~ '^pg_'
       ), application_relations AS (
         SELECT c.oid, c.relowner, c.relkind FROM pg_catalog.pg_class c
           JOIN application_schemas n ON n.oid = c.relnamespace
          WHERE c.relkind IN ('r', 'p', 'v', 'm', 'S', 'f')
       )
       SELECT EXISTS (SELECT 1 FROM reachable
                       WHERE rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication
                          OR rolname IN ('pg_execute_server_program', 'pg_read_server_files', 'pg_write_server_files',
                                         'pg_maintain', 'pg_create_subscription')) AS privileged_role,
              EXISTS (SELECT 1 FROM pg_catalog.pg_database d JOIN reachable r ON r.oid = d.datdba
                       WHERE d.datname = pg_catalog.current_database()) AS database_owner,
              EXISTS (SELECT 1 FROM application_schemas n JOIN reachable r ON r.oid = n.nspowner) AS schema_owner,
              EXISTS (SELECT 1 FROM application_relations c JOIN reachable r ON r.oid = c.relowner) AS relation_owner,
              (EXISTS (SELECT 1 FROM pg_catalog.pg_proc p
                         JOIN application_schemas n ON n.oid = p.pronamespace
                         JOIN reachable r ON r.oid = p.proowner)
               OR EXISTS (SELECT 1 FROM pg_catalog.pg_type t
                            JOIN application_schemas n ON n.oid = t.typnamespace
                            JOIN reachable r ON r.oid = t.typowner)) AS other_object_owner,
              EXISTS (SELECT 1 FROM reachable r
                       WHERE pg_catalog.has_database_privilege(r.oid, pg_catalog.current_database(), 'CREATE')) AS database_create,
              EXISTS (SELECT 1 FROM reachable r
                       WHERE pg_catalog.has_database_privilege(r.oid, pg_catalog.current_database(), 'TEMP')) AS database_temp,
              EXISTS (SELECT 1 FROM reachable r CROSS JOIN pg_catalog.pg_namespace n
                       WHERE n.nspname !~ '^pg_(temp|toast_temp)_'
                         AND pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE')) AS schema_create,
              EXISTS (SELECT 1 FROM reachable r CROSS JOIN application_relations c
                       WHERE CASE WHEN c.relkind IN ('r', 'p', 'v', 'f')
                                  THEN pg_catalog.has_table_privilege(r.oid, c.oid, 'TRIGGER')
                                  ELSE false END) AS table_trigger,
              EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m JOIN reachable r ON r.oid = m.member
                       WHERE m.admin_option) AS role_admin_option`,
    );
    const capability = capabilities.rows[0];
    if (!capability || Object.values(capability).some((value) => value !== false)) {
      throw new DeploymentCheckError('DEPLOYMENT_CHECK_RUNTIME_DDL_OR_OWNER_PRIVILEGES');
    }

    let applied: string[];
    try {
      const ledger = await client.query<{ version: string }>('SELECT version FROM public.schema_migrations');
      applied = ledger.rows.map((row) => row.version);
    } catch {
      // Ask the operator for SELECT on the ledger, never owner/migrator credentials.
      throw new DeploymentCheckError('DEPLOYMENT_CHECK_MIGRATION_LEDGER_UNREADABLE');
    }
    const versions = new Set(applied);
    if (migrations.some((file) => !versions.has(file))) {
      throw new DeploymentCheckError('DEPLOYMENT_CHECK_MIGRATIONS_MISSING');
    }

    const indexes = await client.query<IndexState>(
      `SELECT index_relation.relname::text AS name, table_relation.relname::text AS table_name,
              i.indisvalid AS valid, i.indisready AS ready, method.amname::text AS access_method,
              ARRAY(SELECT a.attname::text
                      FROM unnest(i.indkey::smallint[]) WITH ORDINALITY AS k(attnum, position)
                      JOIN pg_catalog.pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
                     WHERE k.position <= i.indnkeyatts ORDER BY k.position) AS columns,
              ARRAY(SELECT (option & 1) = 1
                      FROM unnest(i.indoption::smallint[]) WITH ORDINALITY AS o(option, position)
                     ORDER BY position) AS descending,
              pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS predicate,
              i.indexprs IS NULL AS no_expressions
         FROM pg_catalog.pg_index i
         JOIN pg_catalog.pg_class index_relation ON index_relation.oid = i.indexrelid
         JOIN pg_catalog.pg_namespace index_schema ON index_schema.oid = index_relation.relnamespace
         JOIN pg_catalog.pg_class table_relation ON table_relation.oid = i.indrelid
         JOIN pg_catalog.pg_namespace table_schema ON table_schema.oid = table_relation.relnamespace
         JOIN pg_catalog.pg_am method ON method.oid = index_relation.relam
        WHERE index_schema.nspname = 'public' AND table_schema.nspname = 'public'
          AND index_relation.relname = ANY($1::text[])`,
      [PRODUCTION_INDEXES.map((index) => index.name)],
    );
    for (const expected of PRODUCTION_INDEXES) {
      const index = indexes.rows.find((row) => row.name === expected.name);
      const active = 'active' in expected && expected.active;
      const expectedDescending = expected.columns.map((_, position) => !active && position === expected.columns.length - 1);
      if (!index || !index.valid || !index.ready || !index.no_expressions ||
          index.table_name !== expected.table || index.access_method !== 'btree' ||
          JSON.stringify(index.columns) !== JSON.stringify(expected.columns) ||
          JSON.stringify(index.descending) !== JSON.stringify(expectedDescending) ||
          (active ? index.predicate !== 'is_active' : index.predicate !== null)) {
        throw new DeploymentCheckError('DEPLOYMENT_CHECK_PRODUCTION_INDEXES_INVALID');
      }
    }

    if (environment.NODE_ENV === 'production') {
      const tls = await client.query<{ ssl: boolean }>(
        'SELECT ssl FROM pg_catalog.pg_stat_ssl WHERE pid = pg_catalog.pg_backend_pid()',
      );
      if (tls.rows[0]?.ssl !== true) {
        throw new DeploymentCheckError('DEPLOYMENT_CHECK_VERIFIED_TLS_REQUIRED');
      }
    }
    await client.query('COMMIT');
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof DeploymentCheckError) throw error;
    throw new DeploymentCheckError('DEPLOYMENT_CHECK_DATABASE_READ_FAILED');
  }
}

export async function runDeploymentCheck(
  environment: NodeJS.ProcessEnv = process.env,
  args: string[] = process.argv.slice(2),
): Promise<void> {
  if (args.length) throw new DeploymentCheckError('DEPLOYMENT_CHECK_ARGUMENTS_NOT_ALLOWED');
  const databaseUrl = environment.DATABASE_URL?.trim();
  if (!databaseUrl) throw new DeploymentCheckError('DATABASE_URL_REQUIRED');
  const migratorRole = environment.DB_MIGRATOR_ROLE?.trim();
  if (!migratorRole) throw new DeploymentCheckError('DB_MIGRATOR_ROLE_REQUIRED');
  try {
    assertProductionDatabaseTls(databaseUrl, environment);
  } catch {
    throw new DeploymentCheckError('DEPLOYMENT_CHECK_TLS_CONFIGURATION_REQUIRED');
  }
  const migrations = expectedMigrationFiles();
  try {
    const client = new Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      application_name: 'assetx-deployment-check',
    });
    client.on('error', () => undefined);
    try {
      await client.connect();
      assertVerifiedClientTls(client, environment);
      await checkDeployment(client, migrations, migratorRole, environment);
    } finally {
      await client.end();
    }
  } catch (error) {
    if (error instanceof DeploymentCheckError) throw error;
    throw new DeploymentCheckError('DEPLOYMENT_CHECK_DATABASE_READ_FAILED');
  }
}

if (require.main === module) {
  runDeploymentCheck().then(
    () => {
      console.log('Deployment preflight passed: expected migrations, 10 indexes, runtime role separation and TLS policy.');
      console.log('Read-only catalog checks do not audit SECURITY DEFINER routines or external database access policy.');
    },
    (error) => {
      console.error(error instanceof DeploymentCheckError ? error.message : 'DEPLOYMENT_CHECK_FAILED');
      process.exitCode = 1;
    },
  );
}
