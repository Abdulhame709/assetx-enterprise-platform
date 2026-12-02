import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client } from 'pg';
import {
  assertVerifiedClientTls,
  checkDeployment,
  expectedMigrationFiles,
  PRODUCTION_INDEXES,
  runDeploymentCheck,
} from '../src/bootstrap/deployment-check';

jest.mock('pg', () => ({ Client: jest.fn() }));

const MIGRATIONS = expectedMigrationFiles();
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://fixture-runtime:fixture-password@db.example.test/fixture?sslmode=verify-full',
  DB_MIGRATOR_ROLE: 'assetx_migrator',
};
const ROLE = {
  current_role: 'assetx_runtime', session_role: 'assetx_runtime', runtime_login: true,
  authenticated_exists: true, authenticated_login: false,
  authenticated_member: true, authenticated_usage: true,
  migrator_exists: true, migrator_member: false, row_security_enabled: true,
};
const CAPABILITIES = {
  privileged_role: false, database_owner: false, schema_owner: false, relation_owner: false,
  other_object_owner: false, database_create: false, database_temp: false,
  schema_create: false, table_trigger: false, role_admin_option: false,
};

function indexStates() {
  return PRODUCTION_INDEXES.map((index) => {
    const active = 'active' in index && index.active;
    return {
      name: index.name as string, table_name: index.table as string,
      valid: true, ready: true, no_expressions: true, access_method: 'btree',
      columns: [...index.columns] as string[],
      descending: index.columns.map((_, position) => !active && position === index.columns.length - 1),
      predicate: active ? 'is_active' : null,
    };
  });
}

function fixture(options: {
  role?: Partial<typeof ROLE>;
  capabilities?: Partial<typeof CAPABILITIES>;
  migrations?: string[];
  indexes?: ReturnType<typeof indexStates>;
  ssl?: boolean;
  failSql?: string;
} = {}) {
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (options.failSql && sql.startsWith(options.failSql)) throw new Error(ENV.DATABASE_URL);
    if (sql.includes('AS current_role')) return { rows: [{ ...ROLE, ...options.role }] };
    if (sql.startsWith('WITH reachable')) return { rows: [{ ...CAPABILITIES, ...options.capabilities }] };
    if (sql.startsWith('SELECT version FROM public.schema_migrations')) {
      return { rows: (options.migrations ?? MIGRATIONS).map((version) => ({ version })) };
    }
    if (sql.includes('FROM pg_catalog.pg_index i')) return { rows: options.indexes ?? indexStates() };
    if (sql.startsWith('SELECT ssl')) return { rows: [{ ssl: options.ssl ?? true }] };
    return { rows: [] };
  });
  const client = {
    query,
    host: 'db.example.test',
    connection: {
      stream: {
        encrypted: true, authorized: true,
        getPeerCertificate: () => ({ subjectaltname: 'DNS:db.example.test', subject: { CN: 'db.example.test' } }),
      },
    },
    connect: jest.fn().mockResolvedValue(undefined),
    end: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  };
  return { query, client, database: client as unknown as Client };
}

function sqlCalls(query: ReturnType<typeof fixture>['query']): string[] {
  return query.mock.calls.map(([sql]) => sql);
}

describe('deployment migration manifest', () => {
  it('uses every numbered repository migration filename dynamically, not a hard-coded last version', () => {
    expect(MIGRATIONS.length).toBeGreaterThanOrEqual(17);
    expect(MIGRATIONS).toContain('017_production_indexes.sql');
    expect(MIGRATIONS).toEqual([...MIGRATIONS].sort());
  });

  it('filters unrelated files and refuses missing/empty migration directories', () => {
    const directory = mkdtempSync(join(tmpdir(), 'assetx-preflight-test-'));
    try {
      expect(() => expectedMigrationFiles(directory)).toThrow('MIGRATION_FILES_UNAVAILABLE');
      writeFileSync(join(directory, '002_second.sql'), 'fixture');
      writeFileSync(join(directory, '001_first.sql'), 'fixture');
      writeFileSync(join(directory, 'README.txt'), 'fixture');
      expect(expectedMigrationFiles(directory)).toEqual(['001_first.sql', '002_second.sql']);
      expect(() => expectedMigrationFiles(join(directory, 'missing'))).toThrow('MIGRATION_FILES_UNAVAILABLE');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});

describe('read-only deployment checks', () => {
  it('verifies migrations, exact ten valid index shapes, NOLOGIN membership and separation in one read-only transaction', async () => {
    const { database, query } = fixture();
    await checkDeployment(database, MIGRATIONS, ENV.DB_MIGRATOR_ROLE!, ENV);
    const calls = sqlCalls(query);
    expect(calls[0]).toBe('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
    expect(calls[calls.length - 1]).toBe('COMMIT');
    expect(calls).not.toContain('ROLLBACK');
    expect(calls.every((sql) => /^(BEGIN|SELECT|WITH|COMMIT)$/.test(sql.split(/\s/)[0]))).toBe(true);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('AS current_role'), ['assetx_migrator']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('FROM pg_catalog.pg_index i'), [
      PRODUCTION_INDEXES.map((index) => index.name),
    ]);
    expect(PRODUCTION_INDEXES).toHaveLength(10);
    expect(calls.some((sql) => sql.includes('pg_authid'))).toBe(false);
  });

  it.each([
    { current_role: 'different-role' }, { runtime_login: false }, { row_security_enabled: false },
  ])('requires an actual direct runtime login with RLS enabled: %j', async (role) => {
    const { database, query } = fixture({ role });
    await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', ENV)).rejects.toThrow('DIRECT_RUNTIME_LOGIN_REQUIRED');
    expect(sqlCalls(query)).toContain('ROLLBACK');
  });

  it.each([
    { authenticated_exists: false }, { authenticated_login: true },
    { authenticated_member: false }, { authenticated_usage: false },
  ])('requires authenticated to be NOLOGIN and an effective runtime membership: %j', async (role) => {
    const { database } = fixture({ role });
    await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', ENV))
      .rejects.toThrow('AUTHENTICATED_NOLOGIN_MEMBERSHIP_REQUIRED');
  });

  it.each([{ migrator_exists: false }, { migrator_member: true }])('refuses missing migrator role or membership: %j', async (role) => {
    const { database } = fixture({ role });
    await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', ENV)).rejects.toThrow('MIGRATOR_SEPARATION_REQUIRED');
  });

  it.each(Object.keys(CAPABILITIES) as (keyof typeof CAPABILITIES)[])(
    'refuses dangerous direct/reachable-role capability %s, including PUBLIC TEMP/CREATE grants', async (capability) => {
      const { database, query } = fixture({ capabilities: { [capability]: true } });
      await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', ENV))
        .rejects.toThrow('RUNTIME_DDL_OR_OWNER_PRIVILEGES');
      const sql = sqlCalls(query).find((entry) => entry.startsWith('WITH reachable'))!;
      expect(sql).toContain("pg_catalog.pg_has_role(oid, 'MEMBER')");
      expect(sql).toContain('rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole OR rolreplication');
      expect(sqlCalls(query)).not.toContain('COMMIT');
    },
  );

  it('refuses any missing migration filename, not just a count or version 017', async () => {
    const { database } = fixture({ migrations: MIGRATIONS.slice(1) });
    await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', ENV)).rejects.toThrow('MIGRATIONS_MISSING');
  });

  it('fails safely when runtime lacks SELECT on the migration ledger; never requests elevated credentials', async () => {
    const { database, query } = fixture({ failSql: 'SELECT version FROM public.schema_migrations' });
    await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', ENV))
      .rejects.toThrow(/^DEPLOYMENT_CHECK_MIGRATION_LEDGER_UNREADABLE$/);
    expect(sqlCalls(query)).toContain('ROLLBACK');
  });

  it.each(['missing', 'invalid', 'not-ready', 'wrong-table', 'wrong-method', 'wrong-columns', 'wrong-order', 'wrong-predicate', 'expression'])(
    'refuses a %s index even when its name matches', async (problem) => {
      const indexes = indexStates();
      if (problem === 'missing') indexes.pop();
      if (problem === 'invalid') indexes[0].valid = false;
      if (problem === 'not-ready') indexes[0].ready = false;
      if (problem === 'wrong-table') indexes[0].table_name = 'users';
      if (problem === 'wrong-method') indexes[0].access_method = 'hash';
      if (problem === 'wrong-columns') indexes[0].columns = ['name', 'tenant_id'];
      if (problem === 'wrong-order') indexes[0].descending = [false, true];
      if (problem === 'wrong-predicate') indexes[0].predicate = null;
      if (problem === 'expression') indexes[0].no_expressions = false;
      const { database } = fixture({ indexes });
      await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', ENV))
        .rejects.toThrow('PRODUCTION_INDEXES_INVALID');
    },
  );

  it('also requires server-side TLS in production', async () => {
    const { database, query } = fixture({ ssl: false });
    await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', { NODE_ENV: 'production' }))
      .rejects.toThrow('VERIFIED_TLS_REQUIRED');
    expect(sqlCalls(query)).toContain('ROLLBACK');
  });

  it('redacts all driver errors, including commit failure, and attempts rollback', async () => {
    const { database, query } = fixture({ failSql: 'COMMIT' });
    await expect(checkDeployment(database, MIGRATIONS, 'assetx_migrator', ENV))
      .rejects.toThrow(/^DEPLOYMENT_CHECK_DATABASE_READ_FAILED$/);
    expect(sqlCalls(query)).toContain('ROLLBACK');
  });
});

describe('negotiated production TLS verification', () => {
  it('accepts an authorized TLS socket with a matching hostname and skips socket checks outside production', () => {
    const { database } = fixture();
    expect(() => assertVerifiedClientTls(database, { NODE_ENV: 'production' })).not.toThrow();
    expect(() => assertVerifiedClientTls({} as Client, { NODE_ENV: 'test' })).not.toThrow();
  });

  it.each(['unencrypted', 'unauthorized', 'wrong-hostname', 'no-certificate'])(
    'rejects a %s socket, without printing certificate/connection data', (problem) => {
      const { client } = fixture();
      if (problem === 'unencrypted') client.connection.stream.encrypted = false;
      if (problem === 'unauthorized') client.connection.stream.authorized = false;
      if (problem === 'wrong-hostname') client.host = 'other.example.test';
      if (problem === 'no-certificate') client.connection.stream.getPeerCertificate = () => ({} as never);
      expect(() => assertVerifiedClientTls(client as unknown as Client, { NODE_ENV: 'production' }))
        .toThrow(/^DEPLOYMENT_CHECK_VERIFIED_TLS_REQUIRED$/);
    },
  );
});

describe('deployment preflight CLI contract and finalizers', () => {
  const ClientMock = Client as unknown as jest.Mock;
  let database: ReturnType<typeof fixture>;

  beforeEach(() => {
    database = fixture();
    ClientMock.mockReset().mockImplementation(() => database.client);
  });

  it.each(['DATABASE_URL', 'DB_MIGRATOR_ROLE'])('requires explicit %s without dotenv/fallback credentials', async (key) => {
    await expect(runDeploymentCheck({ ...ENV, [key]: ' ' }, [])).rejects.toThrow(`${key}_REQUIRED`);
    expect(ClientMock).not.toHaveBeenCalled();
  });

  it('refuses command-line connection credentials', async () => {
    await expect(runDeploymentCheck(ENV, [ENV.DATABASE_URL!])).rejects.toThrow(/^DEPLOYMENT_CHECK_ARGUMENTS_NOT_ALLOWED$/);
    expect(ClientMock).not.toHaveBeenCalled();
  });

  it('requires a verify-full URL in production before opening a connection', async () => {
    await expect(runDeploymentCheck({ ...ENV, NODE_ENV: 'production', DATABASE_URL: 'postgresql://user:password@db/fixture' }, []))
      .rejects.toThrow(/^DEPLOYMENT_CHECK_TLS_CONFIGURATION_REQUIRED$/);
    expect(ClientMock).not.toHaveBeenCalled();
  });

  it('uses only runtime DATABASE_URL, succeeds with no JWT/CORS/owner secret, and closes the client', async () => {
    await runDeploymentCheck({ ...ENV, NODE_ENV: 'production' }, []);
    expect(ClientMock).toHaveBeenCalledWith(expect.objectContaining({ connectionString: ENV.DATABASE_URL }));
    expect(database.client.connect).toHaveBeenCalledTimes(1);
    expect(database.client.end).toHaveBeenCalledTimes(1);
  });

  it('closes a connection whose actual TLS socket is unverified', async () => {
    database.client.connection.stream.authorized = false;
    await expect(runDeploymentCheck({ ...ENV, NODE_ENV: 'production' }, []))
      .rejects.toThrow(/^DEPLOYMENT_CHECK_VERIFIED_TLS_REQUIRED$/);
    expect(database.query).not.toHaveBeenCalled();
    expect(database.client.end).toHaveBeenCalledTimes(1);
  });

  it('closes after a failed connection without leaking the driver error', async () => {
    database.client.connect.mockRejectedValue(new Error(ENV.DATABASE_URL));
    await expect(runDeploymentCheck(ENV, [])).rejects.toThrow(/^DEPLOYMENT_CHECK_DATABASE_READ_FAILED$/);
    expect(database.client.end).toHaveBeenCalledTimes(1);
  });

  it('closes and rolls back a failed read-only check', async () => {
    database = fixture({ migrations: [] });
    await expect(runDeploymentCheck(ENV, [])).rejects.toThrow('MIGRATIONS_MISSING');
    expect(sqlCalls(database.query)).toContain('ROLLBACK');
    expect(database.client.end).toHaveBeenCalledTimes(1);
  });

  it('redacts cleanup errors', async () => {
    database.client.end.mockRejectedValue(new Error(ENV.DATABASE_URL));
    await expect(runDeploymentCheck(ENV, [])).rejects.toThrow(/^DEPLOYMENT_CHECK_DATABASE_READ_FAILED$/);
  });
});
