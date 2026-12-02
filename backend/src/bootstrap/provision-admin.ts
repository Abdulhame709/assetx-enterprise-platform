import { readFileSync, statSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { Client } from 'pg';
import { validatePassword } from '../application/password-policy';
import { PasswordHasher } from '../core/ports/auth.port';
import { BcryptHasher } from '../infrastructure/auth/bcrypt.hasher';
import { assertProductionDatabaseTls } from './production-config';

class ProvisionAdminError extends Error {}

export interface ProvisionAdminInput {
  tenantCode: string;
  username: string;
  password: string;
}

/** No echo or masking characters; restore terminal state on every exit path. */
export function promptHiddenPassword(
  label: string,
  input: NodeJS.ReadStream = process.stdin,
  output: NodeJS.WriteStream = process.stdout,
): Promise<string> {
  if (!input.isTTY || !output.isTTY) {
    return Promise.reject(new ProvisionAdminError('INTERACTIVE_TERMINAL_REQUIRED_OR_USE_PASSWORD_FILE'));
  }

  return new Promise((resolve, reject) => {
    let value = '';
    const decoder = new StringDecoder('utf8');
    const wasRaw = Boolean(input.isRaw);
    const wasFlowing = input.readableFlowing === true;
    const cleanup = (): boolean => {
      input.off('data', onData);
      input.off('end', onEnd);
      input.off('error', onError);
      try {
        input.setRawMode(wasRaw);
        // A never-started stdin has readableFlowing=null, not isPaused()=true.
        // Pause it too, otherwise a successful CLI can remain alive after input.
        if (!wasFlowing) input.pause();
        output.write('\n');
        return true;
      } catch {
        return false;
      }
    };
    const onEnd = () => {
      cleanup();
      reject(new ProvisionAdminError('PROVISION_ADMIN_CANCELLED'));
    };
    const onError = () => {
      cleanup();
      reject(new ProvisionAdminError('PROVISION_ADMIN_INPUT_FAILED'));
    };
    const onData = (chunk: Buffer | string) => {
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
      for (const character of text) {
        if (character === '\u0003' || character === '\u0004') {
          onEnd();
          return;
        }
        if (character === '\r' || character === '\n') {
          if (cleanup()) resolve(value);
          else reject(new ProvisionAdminError('PROVISION_ADMIN_INPUT_FAILED'));
          return;
        }
        if (character === '\u007f' || character === '\b') {
          value = Array.from(value).slice(0, -1).join('');
        } else if (!/[\x00-\x1f]/.test(character)) {
          value += character;
        }
      }
    };

    try {
      output.write(label);
      input.setRawMode(true);
      input.on('data', onData);
      input.once('end', onEnd);
      input.once('error', onError);
      input.resume();
    } catch {
      cleanup();
      reject(new ProvisionAdminError('PROVISION_ADMIN_INPUT_FAILED'));
    }
  });
}

function passwordFromFile(filePath: string): string {
  try {
    const stat = statSync(filePath);
    if (!stat.isFile() || stat.size > 64 * 1024) {
      throw new Error('invalid file');
    }
    // Secret mounts commonly add one final newline; spaces remain part of the password.
    const password = readFileSync(filePath, 'utf8').replace(/\r?\n$/, '');
    if (/[\r\n\u0000]/.test(password)) throw new Error('invalid file');
    return password;
  } catch {
    throw new ProvisionAdminError('INITIAL_ADMIN_PASSWORD_FILE_UNREADABLE_OR_INVALID');
  }
}

/** One dedicated connection/transaction; never creates tenants, roles or demo users. */
export async function provisionFirstAdmin(
  client: Pick<Client, 'query'>,
  input: ProvisionAdminInput,
  hasher: PasswordHasher = new BcryptHasher(),
): Promise<void> {
  if (!input.tenantCode.trim()) throw new ProvisionAdminError('TENANT_CODE_REQUIRED');
  if (!input.username.trim()) throw new ProvisionAdminError('INITIAL_ADMIN_USERNAME_REQUIRED');
  try {
    validatePassword(input.password, input.username);
  } catch {
    throw new ProvisionAdminError('PASSWORD_TOO_WEAK');
  }

  let transactionOpen = false;
  try {
    await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    transactionOpen = true;
    // Serialize this maintenance command per tenant. Subsequent READ COMMITTED
    // statements see any administrator committed while this row lock was waiting.
    const tenant = await client.query<{ id: string; status: string }>(
      'SELECT id, status FROM public.tenants WHERE tenant_code = $1 FOR UPDATE',
      [input.tenantCode],
    );
    if (!tenant.rows[0]) throw new ProvisionAdminError('SEEDED_TENANT_REQUIRED');
    if (tenant.rows[0].status !== 'active') throw new ProvisionAdminError('ACTIVE_TENANT_REQUIRED');
    const tenantId = tenant.rows[0].id;
    await client.query("SELECT pg_catalog.set_config('app.tenant_id', $1, true)", [tenantId]);

    const role = await client.query<{ id: string }>(
      `SELECT id FROM public.roles
        WHERE tenant_id = $1 AND name = 'Administrator' AND is_active = true
        FOR SHARE`,
      [tenantId],
    );
    const roleId = role.rows[0]?.id;
    if (!roleId) throw new ProvisionAdminError('SEEDED_ADMINISTRATOR_ROLE_REQUIRED');

    const permissions = await client.query<{ module_name: string }>(
      `SELECT p.module_name FROM public.role_permissions rp
         JOIN public.permissions p ON p.id = rp.permission_id AND p.tenant_id = rp.tenant_id
        WHERE rp.tenant_id = $1 AND rp.role_id = $2 AND p.is_active = true AND p.can_view = true
          AND p.module_name IN ('admin.user', 'admin.role')`,
      [tenantId, roleId],
    );
    const keys = new Set(permissions.rows.map((row) => row.module_name));
    if (!keys.has('admin.user') || !keys.has('admin.role')) {
      throw new ProvisionAdminError('SEEDED_ADMINISTRATOR_PERMISSIONS_REQUIRED');
    }

    const administrators = await client.query(
      'SELECT 1 FROM public.user_roles WHERE tenant_id = $1 AND role_id = $2 LIMIT 1',
      [tenantId, roleId],
    );
    // Even an inactive existing administrator must be recovered through a
    // separate authorized procedure, not silently reset by this first-user tool.
    if (administrators.rows.length) throw new ProvisionAdminError('ADMINISTRATOR_ALREADY_EXISTS');
    const existing = await client.query(
      'SELECT 1 FROM public.users WHERE username = $1 LIMIT 1',
      [input.username],
    );
    if (existing.rows.length) throw new ProvisionAdminError('INITIAL_ADMIN_USERNAME_EXISTS');

    const passwordHash = await hasher.hash(input.password);
    let userId: string;
    try {
      const created = await client.query<{ id: string }>(
        `INSERT INTO public.users (tenant_id, username, password_hash, is_active)
         VALUES ($1, $2, $3, true) RETURNING id`,
        [tenantId, input.username, passwordHash],
      );
      if (!created.rows[0]) throw new ProvisionAdminError('PROVISION_ADMIN_DATABASE_FAILED');
      userId = created.rows[0].id;
    } catch (error) {
      // The global unique constraint also catches usernames hidden by another tenant's RLS.
      if ((error as { code?: string })?.code === '23505') {
        throw new ProvisionAdminError('INITIAL_ADMIN_USERNAME_EXISTS');
      }
      throw error;
    }
    await client.query(
      'INSERT INTO public.user_roles (tenant_id, user_id, role_id) VALUES ($1, $2, $3)',
      [tenantId, userId, roleId],
    );
    await client.query('COMMIT');
    transactionOpen = false;
  } catch (error) {
    if (transactionOpen) await client.query('ROLLBACK').catch(() => undefined);
    if (error instanceof ProvisionAdminError) throw error;
    throw new ProvisionAdminError('PROVISION_ADMIN_DATABASE_FAILED');
  }
}

/** Operator-only entry point: environment and hidden input, never command-line credentials/.env. */
export async function runProvisionAdmin(
  environment: NodeJS.ProcessEnv = process.env,
  args: string[] = process.argv.slice(2),
  prompt: (label: string) => Promise<string> = promptHiddenPassword,
): Promise<void> {
  if (args.length) throw new ProvisionAdminError('PROVISION_ADMIN_ARGUMENTS_NOT_ALLOWED');
  const databaseUrl = environment.DATABASE_URL?.trim();
  if (!databaseUrl) throw new ProvisionAdminError('DATABASE_URL_REQUIRED');
  const tenantCode = environment.TENANT_CODE?.trim();
  if (!tenantCode) throw new ProvisionAdminError('TENANT_CODE_REQUIRED');
  const username = environment.INITIAL_ADMIN_USERNAME?.trim();
  if (!username) throw new ProvisionAdminError('INITIAL_ADMIN_USERNAME_REQUIRED');
  if (environment.PROVISION_ADMIN_CONFIRM !== 'CREATE_FIRST_ADMIN') {
    throw new ProvisionAdminError('PROVISION_ADMIN_CONFIRM_REQUIRED');
  }
  if (environment.INITIAL_ADMIN_PASSWORD !== undefined) {
    throw new ProvisionAdminError('USE_HIDDEN_PASSWORD_OR_INITIAL_ADMIN_PASSWORD_FILE');
  }
  try {
    assertProductionDatabaseTls(databaseUrl, environment);
  } catch {
    throw new ProvisionAdminError('PROVISION_ADMIN_TLS_CONFIGURATION_REQUIRED');
  }

  let password: string;
  if (environment.INITIAL_ADMIN_PASSWORD_FILE !== undefined) {
    password = passwordFromFile(environment.INITIAL_ADMIN_PASSWORD_FILE);
  } else {
    password = await prompt('Initial administrator password (hidden): ');
    if (password !== await prompt('Confirm administrator password (hidden): ')) {
      throw new ProvisionAdminError('PASSWORD_CONFIRMATION_MISMATCH');
    }
  }
  try {
    validatePassword(password, username);
  } catch {
    throw new ProvisionAdminError('PASSWORD_TOO_WEAK');
  }

  try {
    const client = new Client({
      connectionString: databaseUrl,
      connectionTimeoutMillis: 10_000,
      statement_timeout: 30_000,
      lock_timeout: 10_000,
      application_name: 'assetx-provision-admin',
    });
    // pg also emits connection failures as events; never let an uncaught event
    // print driver errors, SQL parameters or connection credentials.
    client.on('error', () => undefined);
    try {
      await client.connect();
      await provisionFirstAdmin(client, { tenantCode, username, password });
    } finally {
      await client.end();
    }
  } catch (error) {
    if (error instanceof ProvisionAdminError) throw error;
    throw new ProvisionAdminError('PROVISION_ADMIN_DATABASE_FAILED');
  }
}

if (require.main === module) {
  runProvisionAdmin().then(
    () => console.log('First administrator created successfully.'),
    (error) => {
      console.error(error instanceof ProvisionAdminError ? error.message : 'PROVISION_ADMIN_FAILED');
      process.exitCode = 1;
    },
  );
}
