const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { checkProductionCompose } = require('./check-compose');

function fixture() {
  const common = {
    restart: 'unless-stopped', init: true, read_only: true,
    cap_drop: ['ALL'], security_opt: ['no-new-privileges:true'],
    logging: { options: { 'max-size': '10m', 'max-file': '5' } },
    networks: { application: null },
  };
  return {
    networks: { application: { internal: true } },
    services: {
      gateway: {
        image: `caddy:2.11.9-alpine@sha256:${'a'.repeat(64)}`,
        environment: { ASSETX_DOMAIN: 'assetx.test', ASSETX_PUBLIC_ORIGIN: 'https://assetx.test' },
        ports: [{ target: 80, published: '80' }, { target: 443, published: '443' }],
      },
      backend: {
        ...structuredClone(common), image: `assetx-backend:${'b'.repeat(40)}`,
        environment: {
          NODE_ENV: 'production', RUN_MIGRATIONS: 'false', TRUST_PROXY_HOPS: '1',
          CORS_ORIGIN: 'https://assetx.test', DB_MIGRATOR_ROLE: 'assetx_migrator',
          DATABASE_URL: 'postgresql://assetx_app:synthetic-sensitive-value@database/assetx?sslmode=verify-full&sslrootcert=/run/secrets/postgres-ca.pem',
        },
        volumes: [{ target: '/run/secrets/postgres-ca.pem', read_only: true }],
      },
      web: {
        ...structuredClone(common), image: `assetx-web:${'b'.repeat(40)}`,
        environment: { NODE_ENV: 'production', HOSTNAME: '0.0.0.0', API_PROXY_TARGET: 'http://backend:3001' },
      },
    },
  };
}

test('accepts the restricted single-gateway production topology', () => {
  assert.equal(checkProductionCompose(fixture()), true);
});

test('accepts a canonical public HTTPS origin with a custom external port', () => {
  const config = fixture();
  config.services.gateway.environment.ASSETX_PUBLIC_ORIGIN = 'https://assetx.test:8443';
  config.services.backend.environment.CORS_ORIGIN = 'https://assetx.test:8443';
  config.services.gateway.ports.find((port) => port.target === 443).published = '8443';
  assert.equal(checkProductionCompose(config), true);
});

for (const [name, origin] of [
  ['missing', undefined], ['HTTP', 'http://assetx.test'], ['another host', 'https://other.test'],
  ['a trailing slash', 'https://assetx.test/'], ['an explicit default port', 'https://assetx.test:443'],
  ['a path', 'https://assetx.test/login'], ['a query', 'https://assetx.test?probe=1'],
  ['a fragment', 'https://assetx.test#fragment'], ['credentials', 'https://user:synthetic-sensitive-value@assetx.test'],
]) {
  test(`rejects a public HTTPS origin with ${name}`, () => {
    const config = fixture();
    config.services.gateway.environment.ASSETX_PUBLIC_ORIGIN = origin;
    config.services.backend.environment.CORS_ORIGIN = origin;
    assert.throws(() => checkProductionCompose(config));
  });
}

test('rejects a CORS origin that omits the public HTTPS port', () => {
  const config = fixture();
  config.services.gateway.environment.ASSETX_PUBLIC_ORIGIN = 'https://assetx.test:8443';
  assert.throws(() => checkProductionCompose(config));
});

for (const [name, mutate] of [
  ['public API port', (c) => { c.services.backend.ports = [{ target: 3001 }]; }],
  ['public web port', (c) => { c.services.web.ports = [{ target: 3000 }]; }],
  ['public database', (c) => { c.services.database = { ports: [{ target: 5432 }] }; }],
  ['host network', (c) => { c.services.backend.network_mode = 'host'; }],
  ['unbounded privilege', (c) => { c.services.backend.privileged = true; }],
  ['unisolated application network', (c) => { c.networks.application.internal = false; }],
  ['mutable release tag', (c) => { c.services.backend.image = 'assetx-backend:latest'; }],
  ['mismatched images', (c) => { c.services.web.image = `assetx-web:${'c'.repeat(40)}`; }],
  ['unpinned gateway', (c) => { c.services.gateway.image = 'caddy:latest'; }],
  ['automatic migration', (c) => { c.services.backend.environment.RUN_MIGRATIONS = 'true'; }],
  ['two trusted hops', (c) => { c.services.backend.environment.TRUST_PROXY_HOPS = '2'; }],
  ['wrong public origin', (c) => { c.services.backend.environment.CORS_ORIGIN = 'http://assetx.test'; }],
  ['unmapped public HTTPS port', (c) => { c.services.gateway.ports.find((port) => port.target === 443).published = '8443'; }],
  ['ephemeral public HTTPS port', (c) => { c.services.gateway.ports.find((port) => port.target === 443).published = '0'; }],
  ['unpublished HTTP port', (c) => { delete c.services.gateway.ports.find((port) => port.target === 80).published; }],
  ['out-of-range HTTP port', (c) => { c.services.gateway.ports.find((port) => port.target === 80).published = '65536'; }],
  ['owner connection', (c) => { c.services.backend.environment.DATABASE_URL = c.services.backend.environment.DATABASE_URL.replace('assetx_app:', 'assetx_migrator:'); }],
  ['leaked migrator secret', (c) => { c.services.backend.environment.MIGRATOR_DATABASE_URL = 'synthetic-sensitive-value'; }],
  ['unverified TLS', (c) => { c.services.backend.environment.DATABASE_URL = c.services.backend.environment.DATABASE_URL.replace('verify-full', 'require'); }],
  ['no CA mount', (c) => { c.services.backend.volumes = []; }],
  ['loopback-only listener', (c) => { c.services.web.environment.HOSTNAME = 'localhost'; }],
  ['web external network', (c) => { c.services.web.networks.public = null; }],
]) {
  test(`rejects ${name}`, () => {
    const config = fixture();
    mutate(config);
    assert.throws(() => checkProductionCompose(config));
  });
}

test('CLI never discloses invalid configuration or parser input', () => {
  for (const input of ['{synthetic-sensitive-value', JSON.stringify({ services: { private: 'synthetic-sensitive-value' } })]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, 'check-compose.js')], { input, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /PRODUCTION_COMPOSE_INVALID/);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-sensitive-value/);
  }
});
