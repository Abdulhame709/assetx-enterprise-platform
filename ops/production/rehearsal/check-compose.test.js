const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { checkProductionCompose } = require('../check-compose');
const { checkRehearsalCompose } = require('./check-compose');

const project = `assetx-rehearsal-${'a'.repeat(16)}`;
const release = 'b'.repeat(40);
function fixture(name = project, httpPort = '0', httpsPort = '0') {
  const common = {
    restart: 'unless-stopped', init: true, read_only: true,
    cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'],
    logging: { options: { 'max-size': '10m', 'max-file': '5' } },
    networks: { application: null },
  };
  const origin = httpsPort === '0' ? 'https://assetx.test' : new URL(`https://assetx.test:${httpsPort}`).origin;
  return {
    name,
    networks: { application: { internal: true } },
    services: {
      gateway: {
        image: `caddy:2.11.9-alpine@sha256:${'c'.repeat(64)}`,
        environment: { ASSETX_DOMAIN: 'assetx.test', ASSETX_PUBLIC_ORIGIN: origin },
        ports: [
          { target: 80, published: httpPort, host_ip: '127.0.0.1', protocol: 'tcp' },
          { target: 443, published: httpsPort, host_ip: '127.0.0.1', protocol: 'tcp' },
        ],
      },
      backend: {
        ...structuredClone(common), image: `${name}-backend:${release}`,
        environment: {
          NODE_ENV: 'production', RUN_MIGRATIONS: 'false', TRUST_PROXY_HOPS: '1',
          CORS_ORIGIN: origin, DB_MIGRATOR_ROLE: 'assetx_migrator',
          DATABASE_URL: 'postgresql://assetx_app:synthetic-sensitive-value@database/assetx_fixture?sslmode=verify-full&sslrootcert=/run/secrets/postgres-ca.pem',
        },
        volumes: [{ target: '/run/secrets/postgres-ca.pem', read_only: true }],
      },
      web: {
        ...structuredClone(common), image: `${name}-web:${release}`,
        environment: { NODE_ENV: 'production', HOSTNAME: '0.0.0.0', API_PROXY_TARGET: 'http://backend:3001' },
      },
    },
  };
}

test('only the isolated adapter accepts per-run images and unallocated loopback ports', () => {
  const config = fixture();
  const original = structuredClone(config);
  assert.throws(() => checkProductionCompose(config));
  assert.equal(checkRehearsalCompose(config, project, release), true);
  assert.deepEqual(config, original);
});

test('the final mapped fixture retains its exact external HTTPS port', () => {
  assert.equal(checkRehearsalCompose(fixture(project, '32080', '32443'), project, release), true);
});

test('concurrent runs of the same commit never share image repositories', () => {
  const other = `assetx-rehearsal-${'d'.repeat(16)}`;
  const first = fixture();
  const second = fixture(other);
  assert.equal(checkRehearsalCompose(first, project, release), true);
  assert.equal(checkRehearsalCompose(second, other, release), true);
  assert.notEqual(first.services.backend.image, second.services.backend.image);
  assert.notEqual(first.services.web.image, second.services.web.image);
  first.services.web.image = second.services.web.image;
  assert.throws(() => checkRehearsalCompose(first, project, release));
});

for (const [name, mutate] of [
  ['production image repository', (c) => { c.services.backend.image = `assetx-backend:${release}`; }],
  ['another project identity', (c) => { c.name = 'assetx-production'; }],
  ['another release', (c) => { c.services.web.image = `${project}-web:${'e'.repeat(40)}`; }],
  ['non-test hostname', (c) => { c.services.gateway.environment.ASSETX_DOMAIN = 'app.example.invalid'; }],
  ['non-loopback publication', (c) => { c.services.gateway.ports[0].host_ip = '0.0.0.0'; }],
  ['mixed allocated and unallocated ports', (c) => { c.services.gateway.ports[0].published = '32080'; }],
  ['invalid published port', (c) => { c.services.gateway.ports[1].published = '65536'; }],
  ['UDP publication', (c) => { c.services.gateway.ports[0].protocol = 'udp'; }],
  ['wrong mapped HTTPS origin', (c) => { c.services.gateway.environment.ASSETX_PUBLIC_ORIGIN = 'https://assetx.test:8443'; }],
  ['operator database hostname', (c) => { c.services.backend.environment.DATABASE_URL = c.services.backend.environment.DATABASE_URL.replace('@database/', '@operator.invalid/'); }],
  ['operator database name', (c) => { c.services.backend.environment.DATABASE_URL = c.services.backend.environment.DATABASE_URL.replace('/assetx_fixture?', '/assetx?'); }],
  ['runtime privilege regression', (c) => { c.services.backend.privileged = true; }],
]) {
  test(`isolated adapter rejects ${name}`, () => {
    const config = fixture();
    mutate(config);
    assert.throws(() => checkRehearsalCompose(config, project, release));
  });
}

test('isolated adapter requires a generated project and a full reviewed SHA', () => {
  assert.throws(() => checkRehearsalCompose(fixture(), 'assetx-production', release));
  assert.throws(() => checkRehearsalCompose(fixture(), project, 'latest'));
});

test('isolated adapter CLI redacts input, parser failures and arguments', () => {
  for (const [args, input] of [
    [[project, release], '{synthetic-sensitive-value'],
    [[project, release], JSON.stringify({ services: { private: 'synthetic-sensitive-value' } })],
    [['synthetic-sensitive-value', release], JSON.stringify(fixture())],
  ]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, 'check-compose.js'), ...args], { input, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ISOLATED_COMPOSE_INVALID/);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-sensitive-value/);
  }
});
