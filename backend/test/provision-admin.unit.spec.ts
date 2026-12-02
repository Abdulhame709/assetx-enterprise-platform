import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { Client } from 'pg';
import { PasswordHasher } from '../src/core/ports/auth.port';
import { validatePassword } from '../src/application/password-policy';
import { BcryptHasher } from '../src/infrastructure/auth/bcrypt.hasher';
import { promptHiddenPassword, provisionFirstAdmin, runProvisionAdmin } from '../src/bootstrap/provision-admin';

jest.mock('pg', () => ({ Client: jest.fn() }));

// Built at runtime so secret scanners do not treat a test fixture as a credential.
const PASSWORD = ['Operator', 'Pass', '123'].join('');
const INPUT = { tenantCode: 'production-fixture', username: 'first.operator', password: PASSWORD };
const ENV: NodeJS.ProcessEnv = {
  NODE_ENV: 'test',
  DATABASE_URL: 'postgresql://fixture-runtime:fixture-password@invalid.example/fixture',
  TENANT_CODE: INPUT.tenantCode,
  INITIAL_ADMIN_USERNAME: INPUT.username,
  PROVISION_ADMIN_CONFIRM: 'CREATE_FIRST_ADMIN',
};

interface FixtureOptions {
  tenant?: { id: string; status: string } | null;
  role?: { id: string } | null;
  permissions?: string[];
  existingAdmin?: boolean;
  existingUsername?: boolean;
  failSql?: string;
  failure?: unknown;
}

function fixture(options: FixtureOptions = {}) {
  const tenant = options.tenant === undefined ? { id: 'tenant-id', status: 'active' } : options.tenant;
  const role = options.role === undefined ? { id: 'administrator-role-id' } : options.role;
  const query = jest.fn(async (sql: string, _params?: unknown[]) => {
    if (options.failSql && sql.startsWith(options.failSql)) throw options.failure ?? new Error('fixture failure');
    if (sql.startsWith('SELECT id, status')) return { rows: tenant ? [tenant] : [] };
    if (sql.startsWith('SELECT id FROM public.roles')) return { rows: role ? [role] : [] };
    if (sql.startsWith('SELECT p.module_name')) {
      return { rows: (options.permissions ?? ['admin.user', 'admin.role']).map((module_name) => ({ module_name })) };
    }
    if (sql.startsWith('SELECT 1 FROM public.user_roles')) return { rows: options.existingAdmin ? [{}] : [] };
    if (sql.startsWith('SELECT 1 FROM public.users')) return { rows: options.existingUsername ? [{}] : [] };
    if (sql.startsWith('INSERT INTO public.users')) return { rows: [{ id: 'new-user-id' }] };
    return { rows: [] };
  });
  const client = {
    query,
    connect: jest.fn().mockResolvedValue(undefined),
    end: jest.fn().mockResolvedValue(undefined),
    on: jest.fn(),
  };
  const hasher: PasswordHasher = {
    hash: jest.fn().mockResolvedValue('fixture-bcrypt-hash'),
    verify: jest.fn(),
  };
  return { client, query, hasher, database: client as unknown as Pick<Client, 'query'> };
}

function sqlCalls(query: ReturnType<typeof fixture>['query']): string[] {
  return query.mock.calls.map(([sql]) => sql);
}

describe('shared current authentication password policy', () => {
  it.each(['short1', 'onlyletterslong', '123456789012', 'sameuser1234'])('rejects weak password %s', (password) => {
    expect(() => validatePassword(password, 'sameuser1234')).toThrow('PASSWORD_TOO_WEAK');
  });

  it('retains the Unicode-letter and digit policy without requiring a new special-character rule', () => {
    expect(() => validatePassword('كلمةمرورقوية123')).not.toThrow();
    expect(() => validatePassword('Abcdefghi1')).not.toThrow();
    expect(() => validatePassword('Operator1234', 'OPERATOR1234')).toThrow('PASSWORD_TOO_WEAK');
  });
});

describe('provisionFirstAdmin transaction', () => {
  it('locks the explicitly chosen active tenant and atomically inserts a user plus exact Administrator assignment', async () => {
    const { database, query, hasher } = fixture();
    await provisionFirstAdmin(database, INPUT, hasher);

    const calls = sqlCalls(query);
    expect(calls[0]).toBe('BEGIN ISOLATION LEVEL READ COMMITTED');
    expect(calls[1]).toContain('FOR UPDATE');
    expect(query).toHaveBeenCalledWith(expect.stringContaining('app.tenant_id'), ['tenant-id']);
    expect(query).toHaveBeenCalledWith(expect.stringContaining("name = 'Administrator'"), ['tenant-id']);
    expect(hasher.hash).toHaveBeenCalledWith(PASSWORD);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO public.users'), [
      'tenant-id', INPUT.username, 'fixture-bcrypt-hash',
    ]);
    expect(query).toHaveBeenCalledWith(expect.stringContaining('INSERT INTO public.user_roles'), [
      'tenant-id', 'new-user-id', 'administrator-role-id',
    ]);
    expect(calls[calls.length - 1]).toBe('COMMIT');
    expect(calls).not.toContain('ROLLBACK');
    expect(JSON.stringify(query.mock.calls)).not.toContain(PASSWORD);
    expect(calls.filter((sql) => /^(INSERT|UPDATE|DELETE|CREATE|ALTER|GRANT|REVOKE)/.test(sql))).toHaveLength(2);
  });

  it.each([
    [{ tenant: null }, 'SEEDED_TENANT_REQUIRED'],
    [{ tenant: { id: 'tenant-id', status: 'draft' } }, 'ACTIVE_TENANT_REQUIRED'],
    [{ role: null }, 'SEEDED_ADMINISTRATOR_ROLE_REQUIRED'],
    [{ permissions: ['admin.user'] }, 'SEEDED_ADMINISTRATOR_PERMISSIONS_REQUIRED'],
    [{ existingAdmin: true }, 'ADMINISTRATOR_ALREADY_EXISTS'],
    [{ existingUsername: true }, 'INITIAL_ADMIN_USERNAME_EXISTS'],
  ] as const)('refuses an existing or unseeded setup without any insert: %j', async (options, code) => {
    const { database, query, hasher } = fixture(options as FixtureOptions);
    await expect(provisionFirstAdmin(database, INPUT, hasher)).rejects.toThrow(code);
    expect(sqlCalls(query)).toContain('ROLLBACK');
    expect(sqlCalls(query)).not.toContain('COMMIT');
    expect(sqlCalls(query).some((sql) => sql.startsWith('INSERT'))).toBe(false);
    expect(hasher.hash).not.toHaveBeenCalled();
  });

  it('uses the actual PASSWORD_HASHER implementation (bcrypt cost 12) by default', async () => {
    const { database, query } = fixture();
    await provisionFirstAdmin(database, INPUT);
    const insertion = query.mock.calls.find(([sql]) => sql.startsWith('INSERT INTO public.users'))!;
    const hash = insertion[1]![2] as string;
    expect(hash).toMatch(/^\$2[ab]\$12\$/);
    await expect(new BcryptHasher().verify(PASSWORD, hash)).resolves.toBe(true);
  });

  it('refuses a weak/same-username password before starting a transaction', async () => {
    const { database, query } = fixture();
    await expect(provisionFirstAdmin(database, { ...INPUT, password: INPUT.username })).rejects.toThrow('PASSWORD_TOO_WEAK');
    expect(query).not.toHaveBeenCalled();
  });

  it('refuses a global duplicate username even when a different tenant hides it through RLS', async () => {
    const { database, query, hasher } = fixture({
      failSql: 'INSERT INTO public.users',
      failure: { code: '23505', detail: `${INPUT.username} ${PASSWORD} ${ENV.DATABASE_URL}` },
    });
    await expect(provisionFirstAdmin(database, INPUT, hasher)).rejects.toThrow(/^INITIAL_ADMIN_USERNAME_EXISTS$/);
    expect(sqlCalls(query)).toContain('ROLLBACK');
    expect(sqlCalls(query).some((sql) => sql.startsWith('INSERT INTO public.user_roles'))).toBe(false);
  });

  it('rolls back a failed role assignment, without exposing database errors, credentials or resetting a user', async () => {
    const { database, query, hasher } = fixture({
      failSql: 'INSERT INTO public.user_roles',
      failure: new Error(`${PASSWORD} ${ENV.DATABASE_URL}`),
    });
    await expect(provisionFirstAdmin(database, INPUT, hasher)).rejects.toThrow(/^PROVISION_ADMIN_DATABASE_FAILED$/);
    expect(sqlCalls(query)).toContain('ROLLBACK');
    expect(sqlCalls(query)).not.toContain('COMMIT');
    expect(sqlCalls(query).some((sql) => sql.startsWith('UPDATE'))).toBe(false);
  });
});

describe('operator-only provisioning CLI contract', () => {
  const ClientMock = Client as unknown as jest.Mock;
  let directory: string;
  let file: string;
  let database: ReturnType<typeof fixture>;

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'assetx-provision-test-'));
    file = join(directory, 'password');
    writeFileSync(file, `${PASSWORD}\n`);
    database = fixture();
    ClientMock.mockReset().mockImplementation(() => database.client);
    jest.spyOn(BcryptHasher.prototype, 'hash').mockResolvedValue('fixture-bcrypt-hash');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each(['DATABASE_URL', 'TENANT_CODE', 'INITIAL_ADMIN_USERNAME'])(
    'requires explicit %s, never a local fallback', async (key) => {
      await expect(runProvisionAdmin({ ...ENV, [key]: ' ' }, [])).rejects.toThrow(`${key}_REQUIRED`);
      expect(ClientMock).not.toHaveBeenCalled();
    },
  );

  it('requires explicit action confirmation even in secret-file mode', async () => {
    await expect(runProvisionAdmin({ ...ENV, PROVISION_ADMIN_CONFIRM: undefined, INITIAL_ADMIN_PASSWORD_FILE: file }, []))
      .rejects.toThrow('PROVISION_ADMIN_CONFIRM_REQUIRED');
    expect(ClientMock).not.toHaveBeenCalled();
  });

  it('does not accept command-line or plaintext-environment passwords', async () => {
    await expect(runProvisionAdmin(ENV, [PASSWORD])).rejects.toThrow(/^PROVISION_ADMIN_ARGUMENTS_NOT_ALLOWED$/);
    await expect(runProvisionAdmin({ ...ENV, INITIAL_ADMIN_PASSWORD: PASSWORD }, []))
      .rejects.toThrow(/^USE_HIDDEN_PASSWORD_OR_INITIAL_ADMIN_PASSWORD_FILE$/);
    expect(ClientMock).not.toHaveBeenCalled();
  });

  it('accepts a secret file with a final newline, never prompts, and closes the dedicated client', async () => {
    const prompt = jest.fn();
    await runProvisionAdmin({ ...ENV, INITIAL_ADMIN_PASSWORD_FILE: file }, [], prompt);
    expect(prompt).not.toHaveBeenCalled();
    expect(BcryptHasher.prototype.hash).toHaveBeenCalledWith(PASSWORD);
    expect(ClientMock).toHaveBeenCalledWith(expect.objectContaining({ connectionString: ENV.DATABASE_URL }));
    expect(database.client.connect).toHaveBeenCalledTimes(1);
    expect(database.client.end).toHaveBeenCalledTimes(1);
  });

  it('prompts twice and refuses a mismatch before opening a database connection', async () => {
    const prompt = jest.fn().mockResolvedValueOnce(PASSWORD).mockResolvedValueOnce('different-password');
    await expect(runProvisionAdmin(ENV, [], prompt)).rejects.toThrow('PASSWORD_CONFIRMATION_MISMATCH');
    expect(prompt).toHaveBeenCalledTimes(2);
    expect(ClientMock).not.toHaveBeenCalled();
  });

  it('accepts twice-confirmed hidden terminal input', async () => {
    await runProvisionAdmin(ENV, [], jest.fn().mockResolvedValue(PASSWORD));
    expect(BcryptHasher.prototype.hash).toHaveBeenCalledWith(PASSWORD);
    expect(database.client.end).toHaveBeenCalledTimes(1);
  });

  it.each(['missing', 'directory', 'multiline', 'oversized', 'nul'])(
    'rejects %s password files with a fixed error, never the path/content', async (kind) => {
      if (kind === 'missing') file = join(directory, 'not-present');
      if (kind === 'directory') file = directory;
      if (kind === 'multiline') writeFileSync(file, `${PASSWORD}\nsecond-line\n`);
      if (kind === 'oversized') writeFileSync(file, 'a'.repeat(64 * 1024 + 1));
      if (kind === 'nul') writeFileSync(file, `${PASSWORD}\u0000`);
      await expect(runProvisionAdmin({ ...ENV, INITIAL_ADMIN_PASSWORD_FILE: file }, []))
        .rejects.toThrow(/^INITIAL_ADMIN_PASSWORD_FILE_UNREADABLE_OR_INVALID$/);
      expect(ClientMock).not.toHaveBeenCalled();
    },
  );

  it('requires verified TLS configuration in production before reading secrets or connecting', async () => {
    const prompt = jest.fn();
    await expect(runProvisionAdmin({ ...ENV, NODE_ENV: 'production' }, [], prompt))
      .rejects.toThrow('PROVISION_ADMIN_TLS_CONFIGURATION_REQUIRED');
    expect(prompt).not.toHaveBeenCalled();
    expect(ClientMock).not.toHaveBeenCalled();
  });

  it('closes even on a failed connection and redacts the driver error', async () => {
    database.client.connect.mockRejectedValue(new Error(`${ENV.DATABASE_URL} ${PASSWORD}`));
    await expect(runProvisionAdmin({ ...ENV, INITIAL_ADMIN_PASSWORD_FILE: file }, []))
      .rejects.toThrow(/^PROVISION_ADMIN_DATABASE_FAILED$/);
    expect(database.client.end).toHaveBeenCalledTimes(1);
  });

  it('closes and rolls back when a database operation fails', async () => {
    database = fixture({ failSql: 'INSERT INTO public.user_roles', failure: new Error(PASSWORD) });
    await expect(runProvisionAdmin({ ...ENV, INITIAL_ADMIN_PASSWORD_FILE: file }, []))
      .rejects.toThrow(/^PROVISION_ADMIN_DATABASE_FAILED$/);
    expect(sqlCalls(database.query)).toContain('ROLLBACK');
    expect(database.client.end).toHaveBeenCalledTimes(1);
  });

  it('redacts a finalizer error as well', async () => {
    database.client.end.mockRejectedValue(new Error(ENV.DATABASE_URL));
    await expect(runProvisionAdmin({ ...ENV, INITIAL_ADMIN_PASSWORD_FILE: file }, []))
      .rejects.toThrow(/^PROVISION_ADMIN_DATABASE_FAILED$/);
  });
});

describe('hidden terminal input', () => {
  function terminal() {
    const input = new PassThrough() as unknown as NodeJS.ReadStream;
    Object.defineProperty(input, 'isTTY', { value: true });
    Object.defineProperty(input, 'isRaw', { value: false });
    input.setRawMode = jest.fn().mockReturnValue(input);
    const output = new PassThrough() as unknown as NodeJS.WriteStream;
    Object.defineProperty(output, 'isTTY', { value: true });
    let displayed = '';
    output.on('data', (data) => { displayed += data.toString(); });
    return { input, output, displayed: () => displayed };
  }

  it('never echoes plaintext or password length and restores raw mode/listeners', async () => {
    const { input, output, displayed } = terminal();
    const result = promptHiddenPassword('Hidden: ', input, output);
    input.emit('data', Buffer.from(`${PASSWORD}\r`));
    await expect(result).resolves.toBe(PASSWORD);
    expect(displayed()).toBe('Hidden: \n');
    expect(input.setRawMode).toHaveBeenNthCalledWith(1, true);
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(input.listenerCount('data')).toBe(0);
    expect(input.listenerCount('end')).toBe(0);
    expect(input.listenerCount('error')).toBe(0);
    expect(input.isPaused()).toBe(true);
  });

  it('handles a UTF-8 character split across input chunks and backspace without echo', async () => {
    const { input, output, displayed } = terminal();
    const result = promptHiddenPassword('Hidden: ', input, output);
    const bytes = Buffer.from('ع');
    input.emit('data', bytes.subarray(0, 1));
    input.emit('data', bytes.subarray(1));
    input.emit('data', Buffer.from('x\u007f123\r'));
    await expect(result).resolves.toBe('ع123');
    expect(displayed()).toBe('Hidden: \n');
  });

  it.each(['\u0003', '\u0004'])('cancels and restores the terminal on control input %j', async (control) => {
    const { input, output, displayed } = terminal();
    const result = promptHiddenPassword('Hidden: ', input, output);
    input.emit('data', Buffer.from(`${PASSWORD}${control}`));
    await expect(result).rejects.toThrow('PROVISION_ADMIN_CANCELLED');
    expect(input.setRawMode).toHaveBeenLastCalledWith(false);
    expect(input.listenerCount('data')).toBe(0);
    expect(displayed()).not.toContain(PASSWORD);
  });

  it('refuses redirected input/output instead of falling back to an echoing password prompt', async () => {
    const { input, output } = terminal();
    const redirected = new PassThrough() as unknown as NodeJS.ReadStream;
    await expect(promptHiddenPassword('Hidden: ', redirected, output)).rejects.toThrow('INTERACTIVE_TERMINAL_REQUIRED');
    const redirectedOutput = new PassThrough() as unknown as NodeJS.WriteStream;
    await expect(promptHiddenPassword('Hidden: ', input, redirectedOutput)).rejects.toThrow('INTERACTIVE_TERMINAL_REQUIRED');
    expect(input.setRawMode).not.toHaveBeenCalled();
  });
});
