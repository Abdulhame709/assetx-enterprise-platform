const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const path = require('node:path');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const https = require('node:https');
const http = require('node:http');
const os = require('node:os');
const { main, smokeConfiguration } = require('./release-smoke');

test('requires HTTPS without credentials, query or application path', () => {
  for (const PUBLIC_ORIGIN of ['http://assetx.test', 'https://user:synthetic-sensitive-value@assetx.test', 'https://assetx.test/login', 'https://assetx.test?token=synthetic-sensitive-value']) {
    assert.throws(() => smokeConfiguration({ PUBLIC_ORIGIN }));
  }
  assert.equal(smokeConfiguration({ PUBLIC_ORIGIN: 'https://assetx.test' }).origin.protocol, 'https:');
});

test('address and rate-limit probes are restricted to the isolated test hostname', () => {
  assert.throws(() => smokeConfiguration({ PUBLIC_ORIGIN: 'https://app.example.invalid', SMOKE_ASSERT_PROXY_LIMIT: 'true' }));
  assert.throws(() => smokeConfiguration({ PUBLIC_ORIGIN: 'https://app.example.invalid', SMOKE_CONNECT_IP: '127.0.0.1' }));
  assert.throws(() => smokeConfiguration({ PUBLIC_ORIGIN: 'https://assetx.test', SMOKE_CONNECT_IP: 'not-an-address' }));
  const config = smokeConfiguration({ PUBLIC_ORIGIN: 'https://assetx.test', SMOKE_CONNECT_IP: '127.0.0.1' });
  config.lookup('assetx.test', { all: true }, (error, addresses) => {
    assert.ifError(error);
    assert.deepEqual(addresses, [{ address: '127.0.0.1', family: 4 }]);
  });
});

test('authentication requires both an explicit username and a secret file', () => {
  assert.throws(() => smokeConfiguration({ PUBLIC_ORIGIN: 'https://assetx.test', SMOKE_ADMIN_USERNAME: 'fixture' }));
  assert.throws(() => smokeConfiguration({ PUBLIC_ORIGIN: 'https://assetx.test', SMOKE_ADMIN_PASSWORD_FILE: '/private/password' }));
});

function fakeResponses(t, sseChunks = [], redirectLocation) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'assetx-smoke-sse-'));
  const passwordFile = path.join(directory, 'synthetic-password');
  fs.writeFileSync(passwordFile, 'synthetic-fixture-only');
  const originalRequest = https.request;
  const originalHttpRequest = http.request;
  t.after(() => {
    https.request = originalRequest;
    http.request = originalHttpRequest;
    fs.rmSync(directory, { recursive: true, force: true });
  });
  let rotation = 0;
  let loggedOut = false;
  https.request = (url, _options, callback) => {
    const request = new EventEmitter();
    request.setTimeout = () => request;
    request.destroy = () => request;
    request.end = () => queueMicrotask(() => {
      const response = new EventEmitter();
      response.resume = () => response;
      response.statusCode = 200;
      response.headers = { 'content-type': 'application/json' };
      let body = {};
      if (url.pathname === '/api/assets') response.statusCode = _options.headers.Authorization ? 200 : 401;
      else if (url.pathname === '/api/not-a-real-assetx-route') response.statusCode = 404;
      else if (url.pathname === '/api/auth/logout') { response.statusCode = 201; loggedOut = true; }
      else if (url.pathname === '/api/auth/refresh' && loggedOut) response.statusCode = 401;
      else if (url.pathname === '/api/auth/login' || url.pathname === '/api/auth/refresh') {
        response.statusCode = 201;
        body = { accessToken: 'synthetic-access', refreshToken: `synthetic-refresh-${rotation++}` };
      } else if (url.pathname === '/api/notifications/stream') response.headers['content-type'] = 'text/event-stream';
      callback(response);
      if (response.headers['content-type'] === 'text/event-stream') {
        for (const chunk of sseChunks) response.emit('data', Buffer.from(chunk));
      } else response.emit('data', Buffer.from(JSON.stringify(body)));
      response.emit('end');
    });
    return request;
  };
  http.request = (options, callback) => {
    assert.equal(options.path, '/login?assetx_redirect_probe=1');
    const request = new EventEmitter();
    request.setTimeout = () => request;
    request.destroy = () => request;
    request.end = () => queueMicrotask(() => {
      const response = new EventEmitter();
      response.statusCode = 308;
      response.headers = { location: redirectLocation };
      response.resume = () => response;
      callback(response);
    });
    return request;
  };
  return { PUBLIC_ORIGIN: 'https://assetx.test', SMOKE_ADMIN_USERNAME: 'synthetic', SMOKE_ADMIN_PASSWORD_FILE: passwordFile };
}

test('an SSE response ending before its first event fails instead of hanging', async (t) => {
  const environment = fakeResponses(t);
  let deadline;
  try {
    await assert.rejects(Promise.race([
      main(environment),
      new Promise((_, reject) => { deadline = setTimeout(() => reject(new Error('SSE_CHECK_HUNG')), 1000); }),
    ]), /SSE_ENDED_BEFORE_CONNECT/);
  } finally {
    clearTimeout(deadline);
  }
});

test('SSE connection markers may span multiple HTTP chunks', async (t) => {
  await main(fakeResponses(t, [': con', 'nec', 'ted\n\n']));
});

test('unexpected SSE data has a bounded handshake prefix', async (t) => {
  await assert.rejects(main(fakeResponses(t, ['x'.repeat(1024)])), /SSE_CONNECT_PREFIX_LIMIT/);
});

test('HTTP redirect preserves the standard HTTPS origin, path and query', async (t) => {
  const environment = fakeResponses(t, [': connected\n\n'], 'https://assetx.test/login?assetx_redirect_probe=1');
  await main({ ...environment, SMOKE_HTTP_PORT: '80' });
});

test('HTTP redirect preserves the full HTTPS origin, path and query on a custom port', async (t) => {
  const environment = fakeResponses(t, [': connected\n\n'], 'https://assetx.test:8443/login?assetx_redirect_probe=1');
  await main({ ...environment, PUBLIC_ORIGIN: 'https://assetx.test:8443', SMOKE_HTTP_PORT: '8080' });
});

for (const [name, location] of [
  ['default port instead of the published port', 'https://assetx.test/login?assetx_redirect_probe=1'],
  ['a different nondefault port', 'https://assetx.test:9443/login?assetx_redirect_probe=1'],
  ['HTTP instead of HTTPS', 'http://assetx.test:8443/login?assetx_redirect_probe=1'],
  ['a different hostname', 'https://other.test:8443/login?assetx_redirect_probe=1'],
  ['embedded credentials', 'https://synthetic:synthetic-sensitive-value@assetx.test:8443/login?assetx_redirect_probe=1'],
  ['a changed path', 'https://assetx.test:8443/other?assetx_redirect_probe=1'],
  ['a dropped query', 'https://assetx.test:8443/login'],
  ['an extra fragment', 'https://assetx.test:8443/login?assetx_redirect_probe=1#changed'],
]) {
  test(`rejects an HTTP redirect with ${name}`, async (t) => {
    const environment = fakeResponses(t, [': connected\n\n'], location);
    await assert.rejects(main({ ...environment, PUBLIC_ORIGIN: 'https://assetx.test:8443', SMOKE_HTTP_PORT: '8080' }), /HTTPS_REDIRECT_FAILED/);
  });
}

test('both Caddy entrypoints disable implicit redirects and use the explicit public origin', () => {
  for (const file of ['Caddyfile', 'rehearsal/Caddyfile']) {
    const source = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.match(source, /auto_https disable_redirects/);
    assert.match(source, /http:\/\/[^\n]+:80\s*\{/);
    assert.match(source, /https:\/\/[^\n]+:443\s*\{/);
    assert.match(source, /redir \{\$ASSETX_PUBLIC_ORIGIN\}\{uri\} 308/);
  }
});

test('CLI failure is sanitized and does not make a request', () => {
  const result = spawnSync(process.execPath, [path.join(__dirname, 'release-smoke.js')], {
    env: { ...process.env, PUBLIC_ORIGIN: 'synthetic-sensitive-value' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /RELEASE_SMOKE_FAILED/);
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-sensitive-value/);
});
