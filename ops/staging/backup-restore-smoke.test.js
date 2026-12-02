'use strict';

// No PostgreSQL, network, Docker, credentials or real archives are used. Each
// executable on PATH is our fake below; SQL semantics also need the CI fixture.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ARCHIVE = Buffer.from('PGDMP\0FAKE TEST ARCHIVE\n');
const PRIVATE_ERROR = 'FAKE_PRIVATE_ROW_AND_CREDENTIAL_DO_NOT_LOG';
const RACED_BYTES = Buffer.from('caller-created-during-dump\0keep');

if (process.argv[2] === '--fake-pg') {
  fakePostgres(process.argv[3], process.argv.slice(4));
} else {
  const test = require('node:test');
  const assert = require('node:assert/strict');
  const repoRoot = path.resolve(__dirname, '../..');
  const script = path.join(__dirname, 'backup-restore-smoke.sh');
  const bash = bashExecutable();

  function fixture(t, scenario = {}) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'assetx-restore-test-'));
    const tools = path.join(root, 'bin');
    const temporary = path.join(root, 'temporary');
    fs.mkdirSync(tools);
    fs.mkdirSync(temporary);
    const sentinel = path.join(temporary, 'unowned-sentinel');
    fs.writeFileSync(sentinel, 'not owned by the restore script');
    const configFile = path.join(root, 'scenario.json');
    const logFile = path.join(root, 'calls.jsonl');
    const stateFile = path.join(root, 'state.json');
    fs.writeFileSync(configFile, JSON.stringify(scenario));
    for (const tool of ['psql', 'pg_dump', 'pg_restore']) {
      fs.writeFileSync(path.join(tools, tool), '#!/usr/bin/env bash\nexec ' +
        shellQuote(posix(process.execPath)) + ' ' + shellQuote(posix(__filename)) +
        ' --fake-pg ' + tool + ' "$@"\n', { mode: 0o700 });
    }
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const env = { ...process.env };
    // Windows environment keys are case insensitive; avoid a second Path/PATH.
    for (const name of Object.keys(env)) {
      if (name.toLowerCase() === 'path' || name.startsWith('PG') ||
          ['DATABASE_URL', 'BACKUP_DATABASE_URL', 'RESTORE_DATABASE_URL', 'BACKUP_FILE',
            'ALLOW_DESTRUCTIVE_RESTORE', 'RESTORE_DISPOSABLE_CONFIRM', 'APP_RUNTIME_ROLE'].includes(name)) {
        delete env[name];
      }
    }
    Object.assign(env, {
      PATH: tools + path.delimiter + (process.env.PATH || process.env.Path || ''),
      TMPDIR: posix(temporary),
      DATABASE_URL: 'postgresql://assetx_app:FAKE_SECRET@source.invalid:5432/url_source',
      BACKUP_DATABASE_URL: 'postgresql://backup_reader:FAKE_SECRET@source-alias.invalid:5432/url_backup_alias',
      RESTORE_DATABASE_URL: 'postgresql://scratch_owner:FAKE_SECRET@restore-alias.invalid:5432/url_target',
      RESTORE_DISPOSABLE_CONFIRM: 'empty-isolated-scratch',
      APP_RUNTIME_ROLE: 'assetx_app',
      PGSSLMODE: 'verify-full',
      PGSSLROOTCERT: '/run/secrets/postgres-ca.pem',
      // The native Windows node fake is not libpq. Prevent MSYS from rewriting
      // this deliberately Linux-only CA path when it launches that test fake.
      MSYS2_ENV_CONV_EXCL: 'PGSSLROOTCERT',
      FAKE_PG_CONFIG: configFile,
      FAKE_PG_LOG: logFile,
      FAKE_PG_STATE: stateFile,
    });
    return {
      root, temporary,
      run(overrides = {}) {
        const runEnv = { ...env, ...overrides };
        for (const name of Object.keys(runEnv)) if (runEnv[name] === undefined) delete runEnv[name];
        const result = spawnSync(bash, ['--noprofile', '--norc', posix(script)], {
          cwd: repoRoot, env: runEnv, encoding: 'utf8', timeout: 60000,
        });
        assert.ifError(result.error);
        assert.equal(result.signal, null, 'script must exit, not hang or get killed');
        assert.doesNotMatch(result.stdout + result.stderr, /FAKE_PRIVATE_ROW_AND_CREDENTIAL_DO_NOT_LOG|FAKE_SECRET/);
        assert.equal(fs.readFileSync(sentinel, 'utf8'), 'not owned by the restore script');
        for (const parent of [root, temporary]) {
          assert.deepEqual(fs.readdirSync(parent).filter(name => name.startsWith('assetx-restore-smoke.')), [],
            'all and only internally owned temporary files should be cleaned');
        }
        return result;
      },
      calls() {
        return fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse) : [];
      },
    };
  }

  function failed(result, message) {
    assert.notEqual(result.status, 0, 'unsafe/failed runs must not succeed');
    assert.doesNotMatch(result.stdout, /smoke test passed/);
    if (message) assert.match(result.stderr, message);
  }
  function noRestore(fx) { assert.equal(fx.calls().some(call => call.tool === 'pg_restore'), false); }
  function noDump(fx) { assert.equal(fx.calls().some(call => call.tool === 'pg_dump'), false); noRestore(fx); }

  test('success uses explicit full-data backup login, current migrations, TLS and a single fail-fast restore transaction', t => {
    const fx = fixture(t);
    const result = fx.run();
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /smoke test passed/);
    const calls = fx.calls();
    const dump = calls.find(call => call.tool === 'pg_dump');
    const restore = calls.find(call => call.tool === 'pg_restore');
    assert.equal(dump.connection, 'backup');
    assert.equal(restore.connection, 'target');
    assert.ok(dump.args.includes('--format=custom'));
    assert.ok(restore.args.includes('--single-transaction'));
    assert.ok(restore.args.includes('--exit-on-error'));
    assert.equal(calls.filter(call => call.action === 'verify' && call.connection === 'backup').length, 2);
    assert.equal(calls.filter(call => call.action === 'verify' && call.connection === 'target').length, 1);
    assert.deepEqual(calls.filter(call => call.action === 'preflight' && call.connection === 'target')
      .map(call => call.variables.require_empty), ['true', 'true', 'false']);
    const expectedMigrations = fs.readdirSync(path.join(repoRoot, 'db/migrations'))
      .filter(name => /^\d+_.+\.sql$/.test(name)).sort().join(',');
    assert.ok(expectedMigrations.includes('017_production_indexes.sql'));
    for (const call of calls) {
      assert.equal(call.sslmode, 'verify-full');
      assert.equal(call.sslrootcert, '/run/secrets/postgres-ca.pem');
      assert.ok(call.args.every(arg => !['--clean', '--if-exists', '--create', '--enable-row-security'].includes(arg)));
      if (call.tool === 'psql') {
        assert.equal(call.variables.expected_migrations, expectedMigrations);
        assert.ok(call.args.includes('--no-psqlrc'));
        assert.ok(call.args.includes('--set=ON_ERROR_STOP=1'));
      }
      assert.ok(call.args.includes('--no-password'));
    }
  });

  for (const overrides of [
    { RESTORE_DISPOSABLE_CONFIRM: undefined },
    { RESTORE_DISPOSABLE_CONFIRM: 'true', ALLOW_DESTRUCTIVE_RESTORE: 'true' },
    { BACKUP_DATABASE_URL: undefined },
    { APP_RUNTIME_ROLE: undefined },
    { BACKUP_FILE: '' },
  ]) {
    test('missing/invalid explicit authorization or credentials fail before any database command: ' + JSON.stringify(overrides), t => {
      const fx = fixture(t);
      failed(fx.run(overrides));
      assert.deepEqual(fx.calls(), []);
    });
  }

  test('different URL, host and user aliases cannot hide the same LIVE database name, even across servers', t => {
    const fx = fixture(t, { sourceName: 'assetx_restore_smoke_origin', targetName: 'assetx_restore_smoke_origin' });
    failed(fx.run(), /same live database name/);
    assert.equal(fx.calls().filter(call => call.action === 'identity').length, 3);
    noDump(fx);
  });

  for (const scenario of [
    { backupName: 'another_source' }, { backupServer: 'f'.repeat(64) },
  ]) {
    test('explicit backup connection must match the live source identity: ' + JSON.stringify(scenario), t => {
      const fx = fixture(t, scenario);
      failed(fx.run(), /does not identify the live source/);
      noDump(fx);
    });
  }

  for (const scenario of [
    { targetName: 'production' }, { occupied: true }, { nonempty: true },
    { publicConnect: true }, { runtimeConnect: true }, { runtimeOwnsDatabase: true },
    { backupRuntime: true }, { backupCannotBypassRls: true }, { backupCannotReadAll: true },
  ]) {
    test('unsafe target or insufficient backup privileges stop before dumping: ' + JSON.stringify(scenario), t => {
      const fx = fixture(t, scenario);
      failed(fx.run());
      noDump(fx);
    });
  }

  test('scratch isolation is checked again after the dump; no session eviction or ACL repair', t => {
    const fx = fixture(t, { isolationLostDuringDump: true });
    failed(fx.run(), /safety\/isolation changed before restore/);
    assert.ok(fx.calls().some(call => call.tool === 'pg_dump'));
    noRestore(fx);
  });

  test('isolation loss after restore prevents a successful report and backup publication', t => {
    const fx = fixture(t, { isolationLostAfterRestore: true });
    const output = path.join(fx.root, 'not-published.dump');
    failed(fx.run({ BACKUP_FILE: posix(output) }), /isolation changed after restore/);
    assert.equal(fs.existsSync(output), false);
  });

  test('existing caller backup bytes are preserved exactly and no database is contacted', t => {
    const fx = fixture(t);
    const output = path.join(fx.root, 'personal-backup.dump');
    const bytes = Buffer.from([0, 255, 80, 71, 68, 77, 80, 13, 10]);
    fs.writeFileSync(output, bytes);
    failed(fx.run({ BACKUP_FILE: posix(output) }), /already exists or is a symlink/);
    assert.deepEqual(fs.readFileSync(output), bytes);
    assert.deepEqual(fx.calls(), []);
  });

  for (const dangling of [false, true]) {
    test((dangling ? 'dangling' : 'existing') + ' caller output symlinks are refused without following, replacing or deleting them', t => {
      const fx = fixture(t);
      const victim = path.join(fx.root, 'victim-directory');
      if (!dangling) {
        fs.mkdirSync(victim);
        fs.writeFileSync(path.join(victim, 'sentinel'), ARCHIVE);
      }
      const output = path.join(fx.root, 'backup-link');
      // Directory junctions need no Windows developer/admin symlink privilege,
      // and are still symlink outputs that the script must categorically refuse.
      fs.symlinkSync(victim, output, process.platform === 'win32' ? 'junction' : 'dir');
      failed(fx.run({ BACKUP_FILE: posix(output) }), /already exists or is a symlink/);
      assert.equal(fs.lstatSync(output).isSymbolicLink(), true);
      if (!dangling) {
        assert.deepEqual(fs.readdirSync(victim), ['sentinel']);
        assert.deepEqual(fs.readFileSync(path.join(victim, 'sentinel')), ARCHIVE);
      } else assert.equal(fs.existsSync(victim), false);
      assert.deepEqual(fx.calls(), []);
    });
  }

  test('new caller archive is retained only on success and never passed to dump/restore', t => {
    const fx = fixture(t);
    const output = path.join(fx.root, 'retained.dump');
    const result = fx.run({ BACKUP_FILE: posix(output) });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readFileSync(output), ARCHIVE);
    for (const call of fx.calls().filter(call => call.tool !== 'psql')) {
      assert.ok(call.args.every(arg => !arg.includes('retained.dump')));
    }
  });

  for (const raceType of ['file', 'symlink']) {
    test('a caller ' + raceType + ' appearing during the dump is not overwritten or deleted at publication', t => {
      const fx = fixture(t, { outputRace: raceType });
      const output = path.join(fx.root, 'raced-output');
      const victim = path.join(fx.root, 'race-victim');
      fs.mkdirSync(victim);
      fs.writeFileSync(path.join(victim, 'sentinel'), RACED_BYTES);
      failed(fx.run({ BACKUP_FILE: posix(output), FAKE_CALLER_OUTPUT: output, FAKE_RACE_VICTIM: victim }), /could not be published/);
      if (raceType === 'file') assert.deepEqual(fs.readFileSync(output), RACED_BYTES);
      else {
        assert.equal(fs.lstatSync(output).isSymbolicLink(), true);
        assert.deepEqual(fs.readdirSync(victim), ['sentinel']);
      }
      assert.deepEqual(fs.readFileSync(path.join(victim, 'sentinel')), RACED_BYTES);
    });
  }

  for (const failAt of ['identity-source', 'identity-backup', 'identity-target', 'preflight-backup',
    'preflight-target-1', 'verify-backup-1', 'dump', 'identity-backup-2', 'verify-backup-2',
    'preflight-target-2', 'restore', 'preflight-target-3', 'verify-target-1']) {
    test('command/query failure is closed, private, and cleans only owned files: ' + failAt, t => {
      const fx = fixture(t, { failAt });
      const output = path.join(fx.root, 'failed-run.dump');
      failed(fx.run({ BACKUP_FILE: posix(output) }));
      assert.equal(fs.existsSync(output), false, 'never publish an incomplete/unverified archive');
      if (!['restore', 'preflight-target-3', 'verify-target-1'].includes(failAt)) noRestore(fx);
    });
  }

  for (const scenario of [
    { emptyDump: true }, { malformedIdentity: true }, { malformedSummary: true },
    { invalidSourceMigrations: true }, { invalidSourceIndex: true }, { invalidSourceFunction: true },
    { sourceChanged: true }, { sourceIdentityChanged: true },
  ]) {
    test('invalid source, archive, or changing-source evidence prevents restore: ' + JSON.stringify(scenario), t => {
      const fx = fixture(t, scenario);
      failed(fx.run());
      noRestore(fx);
    });
  }

  for (const scenario of [{ dataMismatch: true }, { invalidRestoredDefinitions: true }]) {
    test('restored schema/data evidence must match, not merely exist: ' + JSON.stringify(scenario), t => {
      const fx = fixture(t, scenario);
      failed(fx.run());
      assert.ok(fx.calls().some(call => call.tool === 'pg_restore'));
    });
  }

  test('SQL guard/definition contracts cover live ACLs, occupancy, RLS and all ten exact migration-017 indexes', () => {
    const preflight = fs.readFileSync(path.join(__dirname, 'backup-restore-preflight.sql'), 'utf8');
    const verify = fs.readFileSync(path.join(__dirname, 'backup-restore-verify.sql'), 'utf8');
    assert.match(preflight, /pg_stat_activity[\s\S]*pid <> pg_backend_pid\(\)/);
    assert.match(preflight, /aclexplode[\s\S]*a\.grantee = 0 AND a\.privilege_type = 'CONNECT'/);
    assert.match(preflight, /has_database_privilege\(runtime_role\.oid, database_record\.oid, 'CONNECT'\)/);
    assert.match(preflight, /pg_has_role\(runtime_role\.oid, database_record\.datdba, 'MEMBER'\)/);
    assert.match(preflight, /login_role\.rolsuper OR login_role\.rolbypassrls/);
    assert.match(preflight, /has_table_privilege[\s\S]*has_sequence_privilege/);
    assert.match(preflight, /pg_class[\s\S]*pg_proc[\s\S]*pg_type[\s\S]*pg_extension/);
    assert.match(verify, /actual_versions IS DISTINCT FROM expected_versions/);
    assert.match(verify, /i\.indisvalid IS DISTINCT FROM true[\s\S]*i\.indisready IS DISTINCT FROM true[\s\S]*i\.indislive IS DISTINCT FROM true/);
    assert.match(verify, /pg_get_indexdef\(i\.indexrelid\) IS DISTINCT FROM e\.definition/);
    const migration017 = fs.readFileSync(path.join(repoRoot, 'db/migrations/017_production_indexes.sql'), 'utf8');
    const indexes = [...migration017.matchAll(/CREATE INDEX IF NOT EXISTS\s+(\w+)\s+ON (\w+) (\([^;]+);/g)];
    assert.equal(indexes.length, 10);
    for (const [, name, table, columnsAndPredicate] of indexes) {
      assert.ok(verify.includes('CREATE INDEX ' + name + ' ON public.' + table + ' USING btree ' + columnsAndPredicate));
    }
    assert.match(verify, /pg_get_function_result[\s\S]*prosecdef[\s\S]*proconfig[\s\S]*prosrc/);
    for (const name of ['current_tenant_id()', 'set_updated_at()', 'authenticate_user(text)']) assert.ok(verify.includes('public.' + name));
    // A read-only BYPASSRLS backup login intentionally has no authentication
    // EXECUTE grant; validate that restricted function through catalogs only.
    assert.doesNotMatch(verify, /\b(?:FROM|PERFORM)\s+public\.authenticate_user\s*\(/i);
    assert.match(verify, /has_function_privilege\([\s\S]*'public\.authenticate_user\(text\)'/);
    assert.match(verify, /sha256\(convert_to\(\$1[\s\S]*to_jsonb\(t\)::text/);
    assert.match(verify, /sum\([\s\S]*row_hash, 49, 16/);
    assert.match(verify, /SELECT last_value, is_called/);
    assert.match(verify, /pg_largeobject_metadata/);
    for (const sql of [preflight, verify]) {
      assert.doesNotMatch(sql, /\b(?:REVOKE|GRANT|DROP|TRUNCATE)\s|pg_(?:terminate|cancel)_backend\s*\(/i);
    }
  });
}

function posix(value) { return value.replace(/\\/g, '/'); }
function shellQuote(value) { return "'" + value.replace(/'/g, "'\\''") + "'"; }
function bashExecutable() {
  if (process.platform !== 'win32') return 'bash';
  const candidates = [process.env.BASH, process.env.SHELL,
    'C:/Program Files/Git/bin/bash.exe', 'C:/Program Files/Git/usr/bin/bash.exe',
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs/Git/bin/bash.exe')];
  return candidates.find(candidate => candidate && fs.existsSync(candidate)) || 'bash';
}

function fakePostgres(tool, args) {
  const config = JSON.parse(fs.readFileSync(process.env.FAKE_PG_CONFIG, 'utf8'));
  const statePath = process.env.FAKE_PG_STATE;
  const state = fs.existsSync(statePath) ? JSON.parse(fs.readFileSync(statePath, 'utf8')) : {};
  const option = name => {
    const value = args.find(arg => arg.startsWith(name + '='));
    return value && value.slice(name.length + 1);
  };
  const variables = Object.fromEntries(args.filter(arg => arg.startsWith('--set=')).map(arg => {
    const assignment = arg.slice('--set='.length);
    const split = assignment.indexOf('=');
    return [assignment.slice(0, split), assignment.slice(split + 1)];
  }));
  const url = option('--dbname');
  const connection = url === process.env.DATABASE_URL ? 'source' : url === process.env.BACKUP_DATABASE_URL ? 'backup' :
    url === process.env.RESTORE_DATABASE_URL ? 'target' : 'unknown';
  const action = tool === 'psql' ? args.some(arg => arg.includes('assetx-smoke:identity')) ? 'identity' :
    (option('--file') || '').endsWith('backup-restore-preflight.sql') ? 'preflight' : 'verify' :
    tool === 'pg_dump' ? 'dump' : 'restore';
  const key = action + '-' + connection;
  const number = state[key] = (state[key] || 0) + 1;
  fs.writeFileSync(statePath, JSON.stringify(state));
  fs.appendFileSync(process.env.FAKE_PG_LOG, JSON.stringify({ tool, args, variables, connection, action, number,
    sslmode: process.env.PGSSLMODE, sslrootcert: process.env.PGSSLROOTCERT }) + '\n');
  const error = () => { process.stderr.write(PRIVATE_ERROR + '\n'); process.exit(37); };
  const failHere = () => [action, key, key + '-' + number].includes(config.failAt);
  if (connection === 'unknown') return error();
  if (action === 'identity') {
    if (failHere()) return error();
    if (config.malformedIdentity) { process.stdout.write('unexpected|response\n'); return; }
    const name = connection === 'target' ? (config.targetName || 'assetx_restore_smoke_test') :
      connection === 'backup' ? (config.backupName || config.sourceName || 'assetx_source') : (config.sourceName || 'assetx_source');
    let server = connection === 'target' ? '2'.repeat(64) :
      connection === 'backup' ? (config.backupServer || '1'.repeat(64)) : '1'.repeat(64);
    if (config.sourceIdentityChanged && connection === 'backup' && number > 1) server = 'e'.repeat(64);
    process.stdout.write(Buffer.from(name).toString('hex') + '|' + server + '\n');
  } else if (action === 'preflight') {
    if (failHere()) return error();
    if (connection === 'backup' && (config.backupRuntime || config.backupCannotBypassRls || config.backupCannotReadAll)) return error();
    if (connection === 'target' && (!/^assetx_restore_smoke_[a-z0-9_]+$/.test(config.targetName || 'assetx_restore_smoke_test') ||
      config.occupied || config.publicConnect || config.runtimeConnect || config.runtimeOwnsDatabase ||
      (variables.require_empty === 'true' && config.nonempty) ||
      (config.isolationLostDuringDump && number >= 2) || (config.isolationLostAfterRestore && number >= 3))) return error();
    process.stdout.write('ok\n');
  } else if (action === 'verify') {
    if (failHere()) return error();
    if (connection === 'backup' && (config.invalidSourceMigrations || config.invalidSourceIndex || config.invalidSourceFunction)) return error();
    if (connection === 'target' && config.invalidRestoredDefinitions) return error();
    const digest = config.malformedSummary ? 'not-a-digest' :
      connection === 'target' && config.dataMismatch ? 'c'.repeat(64) :
      connection === 'backup' && number > 1 && config.sourceChanged ? 'b'.repeat(64) : 'a'.repeat(64);
    process.stdout.write(digest + '\n');
  } else if (action === 'dump') {
    fs.writeFileSync(option('--file'), config.emptyDump ? Buffer.alloc(0) : ARCHIVE, { mode: 0o600 });
    if (config.outputRace === 'file') fs.writeFileSync(process.env.FAKE_CALLER_OUTPUT, RACED_BYTES, { flag: 'wx' });
    if (config.outputRace === 'symlink') fs.symlinkSync(process.env.FAKE_RACE_VICTIM, process.env.FAKE_CALLER_OUTPUT,
      process.platform === 'win32' ? 'junction' : 'dir');
    if (failHere()) return error();
  } else if (action === 'restore') {
    if (failHere()) return error();
    if (!fs.readFileSync(args[args.length - 1]).equals(ARCHIVE)) return error();
  } else error();
}
