#!/usr/bin/env node
// Runtime proof for the two PostgreSQL security fixes that cannot be shown by
// the PGlite test suite:
//
//   1. `v_inventory_result` runs with `security_invoker`, so a non-owner role
//      reading it is filtered by the tenant RLS policies instead of the view
//      owner's privileges.
//   2. The login-failure counter is serialized by a PostgreSQL advisory lock, so
//      two backend instances sharing the database cannot both pass the lockout
//      check before either failure is recorded.
//
// It never keeps data: the view probe runs inside a transaction that is rolled
// back, and the counter/user rows it creates are deleted afterwards. Run it
// against an isolated/staging database, never production, after
// `npm run build` (the lockout check uses the compiled application code):
//
//   DATABASE_URL=postgres://... node scripts/verify-postgres-runtime.js
//
// The connecting role must be allowed to `SET ROLE authenticated` (superuser or
// the migration role) and to create/drop one temporary table for the lock probe.
//
// Exit codes: 0 = every check passed, 1 = a check failed, 2 = usage/build error.

const { randomUUID, createHash } = require('node:crypto');
const { Client } = require('pg');

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error('DATABASE_URL is required.');
  process.exit(2);
}

const results = [];
function check(name, ok, detail) {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` (${detail})` : ''}`);
  return ok;
}

function appCode() {
  try {
    return {
      PostgresDatabase: require('../dist/infrastructure/database/postgres.database').PostgresDatabase,
      UserRepository: require('../dist/infrastructure/repositories/user.repository').UserRepository,
      AuditRepository: require('../dist/infrastructure/repositories/audit.repository').AuditRepository,
      AuditService: require('../dist/application/audit.service').AuditService,
      AuthService: require('../dist/application/auth.service').AuthService,
      JwtTokenManager: require('../dist/infrastructure/auth/jwt.token-manager').JwtTokenManager,
    };
  } catch (error) {
    throw new Error(`Compiled backend not found (${error.message}). Run \`npm run build\` first.`);
  }
}

/** 1. The computed view must be `security_invoker` and filter by tenant. */
async function verifyInventoryView(client) {
  const { rows } = await client.query(
    `SELECT coalesce(reloptions::text, '{}') AS options
       FROM pg_class
      WHERE relname = 'v_inventory_result' AND relkind = 'v'`,
  );
  if (!rows.length) {
    check('v_inventory_result exists', false);
    return;
  }
  const options = rows[0].options;
  if (!check('v_inventory_result is security_invoker', /security_invoker=true/.test(options), options)) return;

  const tenantA = randomUUID();
  const tenantB = randomUUID();
  const cycleA = randomUUID();
  const cycleB = randomUUID();
  const assetA = randomUUID();
  const assetB = randomUUID();
  const recordA = randomUUID();
  const recordB = randomUUID();

  await client.query('BEGIN');
  try {
    await client.query(
      `INSERT INTO tenants (id, tenant_code, name, status)
       VALUES ($1, '__ax_verify_a__', 'AX verify A', 'active'),
              ($2, '__ax_verify_b__', 'AX verify B', 'active')`,
      [tenantA, tenantB],
    );
    await client.query(
      `INSERT INTO inventory_cycles (id, tenant_id, year, status)
       VALUES ($1, $3, 9998, 'new'), ($2, $4, 9998, 'new')`,
      [cycleA, cycleB, tenantA, tenantB],
    );
    await client.query(
      `INSERT INTO assets (id, tenant_id, name, base_asset_code, full_asset_code)
       VALUES ($1, $3, 'AX verify A', '9998-0001', '__ax_verify_a__@probe'),
              ($2, $4, 'AX verify B', '9998-0002', '__ax_verify_b__@probe')`,
      [assetA, assetB, tenantA, tenantB],
    );
    await client.query(
      `INSERT INTO inventory_records (id, tenant_id, cycle_id, asset_id, expected_quantity)
       VALUES ($1, $3, $5, $7, 1), ($2, $4, $6, $8, 1)`,
      [recordA, recordB, tenantA, tenantB, cycleA, cycleB, assetA, assetB],
    );

    await client.query('SET LOCAL ROLE authenticated');
    const ids = [recordA, recordB];

    await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenantA]);
    const asA = (await client.query(
      'SELECT count(*) FILTER (WHERE id = $1)::int AS own, count(*) FILTER (WHERE id = $2)::int AS other FROM v_inventory_result WHERE id = ANY($3::uuid[])',
      [recordA, recordB, ids],
    )).rows[0];

    await client.query('SELECT set_config($1, $2, true)', ['app.tenant_id', tenantB]);
    const asB = (await client.query(
      'SELECT count(*) FILTER (WHERE id = $1)::int AS other, count(*) FILTER (WHERE id = $2)::int AS own FROM v_inventory_result WHERE id = ANY($3::uuid[])',
      [recordA, recordB, ids],
    )).rows[0];

    check('view returns only tenant A rows for tenant A', asA.own === 1 && asA.other === 0, JSON.stringify(asA));
    check('view returns only tenant B rows for tenant B', asB.own === 1 && asB.other === 0, JSON.stringify(asB));
  } finally {
    await client.query('ROLLBACK');
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 2. The advisory lock must serialize a read-modify-write across two pools. */
async function verifyAdvisoryLock(app) {
  const db1 = new app.PostgresDatabase(DATABASE_URL);
  const db2 = new app.PostgresDatabase(DATABASE_URL);
  try {
    await db1.exec(`
      DROP TABLE IF EXISTS verify_advisory_counter;
      CREATE TABLE verify_advisory_counter (id int PRIMARY KEY, value int NOT NULL);
      INSERT INTO verify_advisory_counter VALUES (1, 0);
    `);

    const work = (db) =>
      db.withAdvisoryLock(424242, async () => {
        const { rows } = await db.query('SELECT value FROM verify_advisory_counter WHERE id = 1');
        await sleep(400); // widen the race window
        await db.query('UPDATE verify_advisory_counter SET value = $1 WHERE id = 1', [rows[0].value + 1]);
      });

    await Promise.all([work(db1), (async () => { await sleep(60); await work(db2); })()]);
    const locked = (await db1.query('SELECT value FROM verify_advisory_counter WHERE id = 1')).rows[0].value;
    check('advisory lock serializes two instances', locked === 2, `counter=${locked}`);

    // Negative control: without the lock the same code loses an update.
    await db1.exec('UPDATE verify_advisory_counter SET value = 0 WHERE id = 1');
    const unlockedWork = async (db) => {
      const { rows } = await db.query('SELECT value FROM verify_advisory_counter WHERE id = 1');
      await sleep(400);
      await db.query('UPDATE verify_advisory_counter SET value = $1 WHERE id = 1', [rows[0].value + 1]);
    };
    await Promise.all([unlockedWork(db1), unlockedWork(db2)]);
    const unlocked = (await db1.query('SELECT value FROM verify_advisory_counter WHERE id = 1')).rows[0].value;
    check('unlocked read-modify-write loses an update (control)', unlocked === 1, `counter=${unlocked}`);
  } finally {
    await db1.exec('DROP TABLE IF EXISTS verify_advisory_counter').catch(() => undefined);
    await Promise.all([db1.close(), db2.close()]);
  }
}

/** 3. Ten concurrent bad logins over two instances must record exactly five. */
async function verifyLoginLockout(app) {
  const dbA = new app.PostgresDatabase(DATABASE_URL);
  const dbB = new app.PostgresDatabase(DATABASE_URL);
  const tenant = (await dbA.query('SELECT id FROM tenants ORDER BY created_at LIMIT 1')).rows[0];
  if (!tenant) {
    check('login lockout across instances', false, 'no tenant to attach the probe user to');
    await Promise.all([dbA.close(), dbB.close()]);
    return;
  }

  const username = `__ax_verify_lock_${Date.now()}__`;
  const password = 'VerifyPass123!';
  // bcrypt cost 12 takes seconds per compare on some hosts; ten concurrent
  // attempts would then hit the 10s lock_timeout and measure the timeout path
  // instead of the counter. The counter is hash-independent, so use a fast
  // deterministic hasher here.
  const digest = (plain) => `fast:${createHash('sha256').update(plain).digest('hex')}`;
  const hasher = {
    async hash(plain) { return digest(plain); },
    async verify(plain, hash) { return hash === digest(plain); },
  };
  const build = (db) => new app.AuthService(
    db,
    new app.UserRepository(db),
    hasher,
    new app.JwtTokenManager('a'.repeat(40), 'b'.repeat(40)),
    new app.AuditService(new app.AuditRepository(db), db),
  );
  const authA = build(dbA);
  const authB = build(dbB);
  let userId = null;

  try {
    await authA.register({ tenantId: tenant.id, username, password, full_name: 'AX verify lock' });
    userId = (await dbA.query('SELECT id FROM users WHERE username = $1', [username])).rows[0].id;

    const outcomes = await Promise.all(
      Array.from({ length: 10 }, (_, i) =>
        (i % 2 === 0 ? authA : authB).login({ username, password: 'wrong-password' }).then(
          () => 'success',
          (error) => error.message,
        ),
      ),
    );
    const failed = outcomes.filter((o) => o === 'INVALID_CREDENTIALS').length;
    const locked = outcomes.filter((o) => o === 'ACCOUNT_LOCKED').length;
    const unexpected = outcomes.filter((o) => !['INVALID_CREDENTIALS', 'ACCOUNT_LOCKED'].includes(o));

    await dbA.setTenant(tenant.id);
    const audited = (await dbA.query(
      `SELECT count(*)::int AS n FROM audit_events WHERE user_id = $1 AND action_type = 'AUTH_LOGIN_FAILED'`,
      [userId],
    )).rows[0].n;

    check(
      'ten concurrent bad logins record exactly five failures',
      failed === 5 && locked === 5 && unexpected.length === 0 && audited === 5,
      JSON.stringify({ failed, locked, unexpected, audited }),
    );

    const lockedWithCorrectPassword = await authA.login({ username, password }).then(
      () => 'success',
      (error) => error.message,
    );
    check('correct password is refused while locked', lockedWithCorrectPassword === 'ACCOUNT_LOCKED', lockedWithCorrectPassword);
  } finally {
    if (userId) {
      // Use the tenant context so cleanup also works behind RLS as a non-owner role.
      await dbA.setTenant(tenant.id);
      await dbA.query('DELETE FROM auth_sessions WHERE user_id = $1', [userId]).catch(() => undefined);
      await dbA.query('DELETE FROM user_roles WHERE user_id = $1', [userId]).catch(() => undefined);
      await dbA.query('DELETE FROM audit_events WHERE user_id = $1', [userId]).catch(() => undefined);
      await dbA.query('DELETE FROM users WHERE id = $1', [userId]).catch(() => undefined);
    }
    await Promise.all([dbA.close(), dbB.close()]);
  }
}

async function main() {
  let app;
  try {
    app = appCode();
  } catch (error) {
    console.error(error.message);
    process.exit(2);
  }

  const client = new Client({ connectionString: DATABASE_URL });
  await client.connect();
  try {
    await verifyInventoryView(client);
  } finally {
    await client.end();
  }

  await verifyAdvisoryLock(app);
  await verifyLoginLockout(app);

  const failed = results.filter((result) => !result.ok);
  console.log(JSON.stringify({ checks: results.length, failed: failed.length }, null, 2));
  if (failed.length) process.exitCode = 1;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
