const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const script = path.join(__dirname, 'run.sh').replaceAll('\\', '/');

function refusal(t, { confirmation, dirty = false, gitFailure = false, mode = 'compose-missing', remote = false, remoteContext = false, projectSuffix = 'a'.repeat(16) }) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'assetx-rehearsal-guard-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const log = path.join(directory, 'calls.log');
  const executable = (name, content) => fs.writeFileSync(path.join(directory, name), `#!/usr/bin/env bash\nset -eu\n${content}\n`, { mode: 0o755 });
  executable('uname', "printf 'Linux\\n'");
  const status = gitFailure ? 'exit 1' : dirty === 'ignored'
    ? "case \"$*\" in *'--ignored=matching'*) printf '!! synthetic-private-file\\n';; esac"
    : dirty ? "printf ' M synthetic-fixture\\n'" : ':';
  executable('git', `case "$*" in *'status --porcelain'*) ${status};; *'rev-parse HEAD'*) printf '%040d\\n' 1;; *) exit 1;; esac`);
  executable('openssl', `[[ "$*" == 'rand -hex 8' ]] || exit 91; printf '${projectSuffix}\\n'`);
  executable('docker', `printf '%s\\n' "$*" >> "$REHEARSAL_GUARD_LOG"
case "$*" in
  'compose version') ${mode === 'compose-missing' ? 'exit 1' : 'exit 0'};;
  info) ${mode === 'engine-missing' ? 'exit 1' : 'exit 0'};;
  'context inspect '*) printf '${remoteContext ? 'tcp://synthetic-remote.invalid:2376' : 'unix:///var/run/docker.sock'}\\n';;
  'image inspect '*)
    for key in "\${!SMOKE_@}"; do printf 'inherited-smoke-setting\\n' >> "$REHEARSAL_GUARD_LOG"; done
    ${['image-exists', 'environment-check'].includes(mode) ? 'exit 0' : 'exit 1'};;
  *) exit 93;;
esac`);
  const result = spawnSync('bash', [script], {
    encoding: 'utf8', timeout: 15000,
    env: {
      ...process.env,
      PATH: `${directory.replaceAll('\\', '/')}${process.platform === 'win32' ? ';' : ':'}${process.env.PATH}`,
      ALLOW_ISOLATED_REHEARSAL: confirmation ?? '',
      REHEARSAL_GUARD_LOG: log.replaceAll('\\', '/'),
      DOCKER_HOST: remote ? 'tcp://synthetic-remote.invalid:2376' : remoteContext ? 'unix:///var/run/docker.sock' : '',
      DOCKER_CONTEXT: remoteContext ? 'synthetic-remote-context' : '',
      DATABASE_URL: 'postgresql://synthetic-sensitive-value@never-connect.invalid/assetx',
      JWT_ACCESS_SECRET: 'synthetic-sensitive-value',
      SMOKE_ADMIN_USERNAME: 'synthetic-sensitive-value',
      SMOKE_ADMIN_PASSWORD_FILE: path.join(directory, 'never-read-operator-password'),
      SMOKE_CA_FILE: path.join(directory, 'never-read-operator-ca'),
      SMOKE_CONNECT_IP: '198.51.100.1', SMOKE_ASSERT_PROXY_LIMIT: 'true',
      MSYS_NO_PATHCONV: '1', MSYS2_ENV_CONV_EXCL: 'REHEARSAL_GUARD_LOG',
    },
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ISOLATED_REHEARSAL_FAILED/);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-sensitive-value/);
  const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
  assert.doesNotMatch(calls, /\b(run|up|build|down|rm|prune)\b/);
  return { result, calls };
}

for (const confirmation of ['', 'false', 'yes']) {
  test(`no resource commands without the exact confirmation (${confirmation || 'missing'})`, (t) => {
    const { result, calls } = refusal(t, { confirmation });
    assert.match(result.stderr, /explicit ALLOW_ISOLATED_REHEARSAL=true/);
    assert.equal(calls, '');
  });
}

test('dirty checkout is refused before contacting Docker', (t) => {
  const { result, calls } = refusal(t, { confirmation: 'true', dirty: true });
  assert.match(result.stderr, /clean disposable checkout/);
  assert.equal(calls, '');
});

test('ignored local files are refused instead of entering a release build', (t) => {
  const { result, calls } = refusal(t, { confirmation: 'true', dirty: 'ignored' });
  assert.match(result.stderr, /clean disposable checkout/);
  assert.equal(calls, '');
});

test('a failed git status with empty stdout cannot be mistaken for a clean checkout', (t) => {
  const { result, calls } = refusal(t, { confirmation: 'true', gitFailure: true });
  assert.match(result.stderr, /cannot verify the disposable checkout status/);
  assert.equal(calls, '');
});

test('inherited smoke credentials, secret files and address overrides are discarded', (t) => {
  const { result, calls } = refusal(t, { confirmation: 'true', mode: 'environment-check' });
  assert.match(result.stderr, /fixture image tag already exists/);
  assert.doesNotMatch(calls, /inherited-smoke-setting|never-read-operator/);
});

test('missing Compose cannot create resources', (t) => {
  const { result } = refusal(t, { confirmation: 'true' });
  assert.match(result.stderr, /Docker Compose v2 is required/);
});

test('unavailable engine cannot create resources', (t) => {
  const { result } = refusal(t, { confirmation: 'true', mode: 'engine-missing' });
  assert.match(result.stderr, /local Docker engine is unavailable/);
});

test('remote engine is refused before images or resources are touched', (t) => {
  const { result, calls } = refusal(t, { confirmation: 'true', mode: 'remote', remote: true });
  assert.match(result.stderr, /remote Docker engines are not supported/);
  assert.doesNotMatch(calls, /\bimage\b/);
});

test('a remote Docker context cannot hide behind a local DOCKER_HOST', (t) => {
  const { result, calls } = refusal(t, { confirmation: 'true', mode: 'remote', remoteContext: true });
  assert.match(result.stderr, /remote Docker engines are not supported/);
  assert.doesNotMatch(calls, /\b(info|image)\b/);
});

test('a colliding fixture image is never overwritten', (t) => {
  const { result } = refusal(t, { confirmation: 'true', mode: 'image-exists' });
  assert.match(result.stderr, /fixture image tag already exists/);
});

test('two runs of the same reviewed commit inspect different fixture image repositories', (t) => {
  const first = refusal(t, { confirmation: 'true', mode: 'image-exists', projectSuffix: '1'.repeat(16) });
  const second = refusal(t, { confirmation: 'true', mode: 'image-exists', projectSuffix: '2'.repeat(16) });
  assert.match(first.calls, /image inspect assetx-rehearsal-1111111111111111-backend:0{39}1/);
  assert.match(second.calls, /image inspect assetx-rehearsal-2222222222222222-backend:0{39}1/);
  assert.doesNotMatch(first.calls + second.calls, /image inspect assetx-(backend|web):/);
});

test('the post-restart public smoke cannot inherit an authentication fixture', () => {
  const source = fs.readFileSync(script, 'utf8');
  assert.match(source, /SMOKE_ADMIN_USERNAME='' SMOKE_ADMIN_PASSWORD_FILE='' SMOKE_ASSERT_PROXY_LIMIT=false\s*\\\r?\n\s*node/);
});
