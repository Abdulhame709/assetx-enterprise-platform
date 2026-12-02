import { PGlite } from '@electric-sql/pglite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import { checkDeployment, expectedMigrationFiles } from '../src/bootstrap/deployment-check';
import { applyMigrations } from '../src/bootstrap/migrations';
import { provisionFirstAdmin } from '../src/bootstrap/provision-admin';
import { BcryptHasher } from '../src/infrastructure/auth/bcrypt.hasher';
import { PGliteDatabase } from '../src/infrastructure/database/pglite.database';

/** Fresh in-memory PostgreSQL engine only; no network, .env or existing database. */
describe('production maintenance against an isolated migrated PGlite fixture', () => {
  let pg: PGlite;
  let client: Pick<Client, 'query'>;
  let databaseIdentifier: string;
  const tenantId = '80000000-0000-4000-8000-000000000001';
  const otherTenantId = '80000000-0000-4000-8000-000000000002';
  const input = { tenantCode: 'maintenance-fixture', username: 'fixture-first-admin', password: ['Fixture', 'Operator', '123'].join('') };
  const fastHasher = { hash: async () => 'fixture-hash', verify: async () => false };

  // PGlite keeps the changed session identity on RESET; select its fixture owner explicitly.
  const owner = () => pg.exec('SET SESSION AUTHORIZATION postgres');
  const runtime = () => pg.exec('SET SESSION AUTHORIZATION maintenance_fixture_runtime');

  beforeAll(async () => {
    pg = new PGlite();
    await applyMigrations(new PGliteDatabase(pg));
    client = { query: (sql: string, params?: unknown[]) => pg.query(sql, params) } as unknown as Pick<Client, 'query'>;
    const database = await pg.query<{ name: string }>('SELECT current_database() AS name');
    databaseIdentifier = `"${database.rows[0].name.replace(/"/g, '""')}"`;
    await pg.query(
      `INSERT INTO tenants (id, tenant_code, name, status) VALUES
       ($1, $2, 'Maintenance fixture', 'active'), ($3, 'maintenance-other', 'Other fixture', 'active')`,
      [tenantId, input.tenantCode, otherTenantId],
    );
    await pg.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId]);
    for (const file of ['000_location_types.sql', '001_seed.sql', '002_permissions.sql']) {
      await pg.exec(readFileSync(resolve(__dirname, '../../db/seed', file), 'utf8'));
    }
    await pg.exec(`
      CREATE ROLE maintenance_fixture_runtime LOGIN INHERIT NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE NOREPLICATION;
      CREATE ROLE maintenance_fixture_migrator LOGIN;
      GRANT authenticated TO maintenance_fixture_runtime;
      GRANT SELECT ON public.schema_migrations TO maintenance_fixture_runtime;
      REVOKE ALL ON DATABASE ${databaseIdentifier} FROM PUBLIC;
      GRANT CONNECT ON DATABASE ${databaseIdentifier} TO maintenance_fixture_runtime;
      REVOKE CREATE ON SCHEMA public FROM PUBLIC;
    `);
  });

  beforeEach(async () => {
    await owner();
    await pg.query('DELETE FROM public.users WHERE tenant_id IN ($1, $2)', [tenantId, otherTenantId]);
    await pg.query("SELECT set_config('app.tenant_id', '', false)");
    await runtime();
  });

  afterEach(async () => {
    await owner();
  });

  afterAll(async () => {
    if (pg) await pg.close();
  });

  it('accepts the real migration ledger, all ten exact index definitions and a least-privilege direct runtime role', async () => {
    await expect(checkDeployment(client, expectedMigrationFiles(), 'maintenance_fixture_migrator', { NODE_ENV: 'test' }))
      .resolves.toBeUndefined();
    const ledger = await pg.query<{ count: string }>('SELECT count(*)::text AS count FROM public.schema_migrations');
    expect(Number(ledger.rows[0].count)).toBe(expectedMigrationFiles().length);
  });

  it('detects TEMP granted through PUBLIC without trying any DDL as runtime', async () => {
    await owner();
    await pg.exec(`GRANT TEMP ON DATABASE ${databaseIdentifier} TO PUBLIC`);
    await runtime();
    try {
      await expect(checkDeployment(client, expectedMigrationFiles(), 'maintenance_fixture_migrator', { NODE_ENV: 'test' }))
        .rejects.toThrow('RUNTIME_DDL_OR_OWNER_PRIVILEGES');
    } finally {
      await owner();
      await pg.exec(`REVOKE TEMP ON DATABASE ${databaseIdentifier} FROM PUBLIC`);
    }
  });

  it('creates a working bcrypt-12 user with exactly the seeded Administrator assignment and refuses a second first-admin run', async () => {
    await provisionFirstAdmin(client, input);
    await pg.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId]);
    const users = await pg.query<{ username: string; password_hash: string; role_name: string }>(
      `SELECT u.username, u.password_hash, r.name AS role_name FROM users u
         JOIN user_roles ur ON ur.user_id = u.id AND ur.tenant_id = u.tenant_id
         JOIN roles r ON r.id = ur.role_id AND r.tenant_id = ur.tenant_id
        WHERE u.tenant_id = $1`,
      [tenantId],
    );
    expect(users.rows).toHaveLength(1);
    expect(users.rows[0].username).toBe(input.username);
    expect(users.rows[0].role_name).toBe('Administrator');
    expect(users.rows[0].password_hash).toMatch(/^\$2[ab]\$12\$/);
    await expect(new BcryptHasher().verify(input.password, users.rows[0].password_hash)).resolves.toBe(true);
    await expect(provisionFirstAdmin(client, { ...input, username: 'another-fixture-admin' }, fastHasher))
      .rejects.toThrow('ADMINISTRATOR_ALREADY_EXISTS');
  });

  it('rolls back the user insert when assigning its role fails', async () => {
    await owner();
    await pg.exec('ALTER TABLE public.user_roles ADD CONSTRAINT fixture_deny_assignment CHECK (false) NOT VALID');
    await runtime();
    try {
      await expect(provisionFirstAdmin(client, input, fastHasher)).rejects.toThrow('PROVISION_ADMIN_DATABASE_FAILED');
      await pg.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId]);
      const users = await pg.query('SELECT id FROM users WHERE tenant_id = $1', [tenantId]);
      const assignments = await pg.query('SELECT user_id FROM user_roles WHERE tenant_id = $1', [tenantId]);
      expect(users.rows).toEqual([]);
      expect(assignments.rows).toEqual([]);
    } finally {
      await owner();
      await pg.exec('ALTER TABLE public.user_roles DROP CONSTRAINT fixture_deny_assignment');
    }
  });

  it('refuses a global username already hidden by another tenant\'s RLS and never changes that account', async () => {
    await owner();
    await pg.query(
      'INSERT INTO users (tenant_id, username, password_hash) VALUES ($1, $2, $3)',
      [otherTenantId, input.username, 'unchanged-other-tenant-hash'],
    );
    await runtime();
    await expect(provisionFirstAdmin(client, input, fastHasher)).rejects.toThrow('INITIAL_ADMIN_USERNAME_EXISTS');
    await owner();
    const users = await pg.query<{ tenant_id: string; password_hash: string }>(
      'SELECT tenant_id, password_hash FROM users WHERE username = $1',
      [input.username],
    );
    expect(users.rows).toEqual([{ tenant_id: otherTenantId, password_hash: 'unchanged-other-tenant-hash' }]);
  });

  it('does not invent Administrator when the only seed role is named Admin', async () => {
    await owner();
    await pg.query("UPDATE roles SET name = 'Admin' WHERE tenant_id = $1 AND name = 'Administrator'", [tenantId]);
    await runtime();
    try {
      await expect(provisionFirstAdmin(client, input, fastHasher)).rejects.toThrow('SEEDED_ADMINISTRATOR_ROLE_REQUIRED');
    } finally {
      await owner();
      await pg.query("UPDATE roles SET name = 'Administrator' WHERE tenant_id = $1 AND name = 'Admin'", [tenantId]);
    }
  });
});
