const { readFileSync } = require('node:fs');
const https = require('node:https');
const http = require('node:http');
const { isIP } = require('node:net');

function smokeConfiguration(environment) {
  const origin = new URL(environment.PUBLIC_ORIGIN);
  if (origin.protocol !== 'https:' || origin.username || origin.password || origin.pathname !== '/' || origin.search || origin.hash) {
    throw new Error('HTTPS_ORIGIN_REQUIRED');
  }
  const connectIp = environment.SMOKE_CONNECT_IP;
  if (connectIp && (!isIP(connectIp) || origin.hostname !== 'assetx.test')) throw new Error('TEST_ONLY_ADDRESS_OVERRIDE');
  if (environment.SMOKE_ASSERT_PROXY_LIMIT === 'true' && origin.hostname !== 'assetx.test') throw new Error('TEST_ONLY_THROTTLE_PROBE');
  if (Boolean(environment.SMOKE_ADMIN_USERNAME) !== Boolean(environment.SMOKE_ADMIN_PASSWORD_FILE)) throw new Error('AUTH_FIXTURE_INCOMPLETE');
  return {
    origin,
    ca: environment.SMOKE_CA_FILE ? readFileSync(environment.SMOKE_CA_FILE) : undefined,
    lookup: connectIp ? (_hostname, options, callback) => {
      const address = { address: connectIp, family: isIP(connectIp) };
      if (options.all) callback(null, [address]);
      else callback(null, address.address, address.family);
    } : undefined,
  };
}

async function main(environment = process.env) {
  const config = smokeConfiguration(environment);
  const expect = (condition) => { if (!condition) throw new Error('RELEASE_ASSERTION_FAILED'); };
  const request = (route, { method = 'GET', body, token, headers = {}, stream = false } = {}) => new Promise((resolve, reject) => {
    const encoded = body === undefined ? undefined : JSON.stringify(body);
    const req = https.request(new URL(route, config.origin), {
      method, ca: config.ca, lookup: config.lookup, rejectUnauthorized: true, agent: false,
      headers: {
        ...(encoded ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(encoded) } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers,
      },
    }, (res) => {
      if (stream) {
        if (res.statusCode !== 200 || !String(res.headers['content-type']).startsWith('text/event-stream')) {
          res.resume(); reject(new Error('SSE_RESPONSE_INVALID')); return;
        }
        // HTTP/TLS/proxy chunk boundaries need not align with an SSE comment.
        let initial = '';
        res.on('data', (chunk) => {
          initial = (initial + chunk.toString()).slice(0, 1024);
          if (initial.includes(': connected')) {
            req.destroy();
            resolve({ status: res.statusCode });
          } else if (initial.length >= 1024) {
            req.destroy();
            reject(new Error('SSE_CONNECT_PREFIX_LIMIT'));
          }
        });
        res.on('error', () => reject(new Error('SSE_CONNECTION_FAILED')));
        res.once('end', () => reject(new Error('SSE_ENDED_BEFORE_CONNECT')));
        return;
      }
      const chunks = [];
      let length = 0;
      res.on('data', (chunk) => {
        length += chunk.length;
        if (length > 2 * 1024 * 1024) { req.destroy(); reject(new Error('RESPONSE_LIMIT')); }
        else chunks.push(chunk);
      });
      res.on('error', () => reject(new Error('RESPONSE_FAILED')));
      res.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf8');
          const json = String(res.headers['content-type']).includes('application/json') && text ? JSON.parse(text) : undefined;
          resolve({ status: res.statusCode, json });
        } catch { reject(new Error('INVALID_JSON_RESPONSE')); }
      });
    });
    req.setTimeout(stream ? 5000 : 20000, () => req.destroy(new Error('REQUEST_TIMEOUT')));
    req.on('error', () => reject(new Error('HTTPS_REQUEST_FAILED')));
    req.end(encoded);
  });

  expect((await request('/login')).status === 200);
  expect((await request('/api/health/live')).status === 200);
  expect((await request('/api/health/ready')).status === 200);
  expect((await request('/api/assets?limit=1')).status === 401);
  // /api must not fall through to Next's pages or acquire a double /api prefix.
  expect((await request('/api/not-a-real-assetx-route')).status === 404);
  process.stdout.write('HTTPS login, API routing, readiness and protected-resource checks passed\n');

  if (environment.SMOKE_HTTP_PORT) {
    const expectedLocation = new URL('/login?assetx_redirect_probe=1', config.origin);
    await new Promise((resolve, reject) => {
      const req = http.request({ hostname: config.origin.hostname, port: environment.SMOKE_HTTP_PORT, path: expectedLocation.pathname + expectedLocation.search, lookup: config.lookup, agent: false }, (res) => {
        try {
          const location = new URL(res.headers.location);
          expect([301, 308].includes(res.statusCode) && location.href === expectedLocation.href);
          res.resume(); resolve();
        } catch { res.resume(); reject(new Error('HTTPS_REDIRECT_FAILED')); }
      });
      req.setTimeout(10000, () => req.destroy());
      req.on('error', () => reject(new Error('HTTP_REDIRECT_FAILED')));
      req.end();
    });
    process.stdout.write('HTTP redirects to HTTPS\n');
  }

  if (environment.SMOKE_ADMIN_USERNAME) {
    const password = readFileSync(environment.SMOKE_ADMIN_PASSWORD_FILE, 'utf8').replace(/\r?\n$/, '');
    const login = await request('/api/auth/login', { method: 'POST', body: { username: environment.SMOKE_ADMIN_USERNAME, password } });
    expect(login.status === 201 && typeof login.json?.accessToken === 'string' && typeof login.json?.refreshToken === 'string');
    let session = login.json;
    for (let i = 0; i < 2; i += 1) {
      const refreshed = await request('/api/auth/refresh', { method: 'POST', body: { refreshToken: session.refreshToken } });
      expect(refreshed.status === 201 && typeof refreshed.json?.accessToken === 'string' && typeof refreshed.json?.refreshToken === 'string');
      expect(refreshed.json.refreshToken !== session.refreshToken);
      session = refreshed.json;
    }
    expect((await request('/api/assets?limit=1', { token: session.accessToken })).status === 200);
    await request('/api/notifications/stream', { token: session.accessToken, stream: true });
    const logout = await request('/api/auth/logout', { method: 'POST', token: session.accessToken });
    expect(logout.status === 201);
    expect((await request('/api/auth/refresh', { method: 'POST', body: { refreshToken: session.refreshToken } })).status === 401);
    process.stdout.write('Authenticated API, two refresh rotations, unbuffered SSE and logout checks passed\n');
  }

  if (environment.SMOKE_ASSERT_PROXY_LIMIT === 'true') {
    // Bounded negative probe against the isolated fixture only, never production.
    let limited = false;
    for (let i = 1; i <= 12; i += 1) {
      const result = await request('/api/auth/login', {
        method: 'POST', body: { username: 'ci_missing_proxy_probe', password: 'invalid-synthetic-fixture' },
        headers: { 'X-Forwarded-For': `198.51.100.${i}`, 'X-Real-IP': `198.51.100.${i}` },
      });
      expect([401, 429].includes(result.status));
      if (result.status === 429) { limited = true; break; }
    }
    expect(limited);
    process.stdout.write('Spoofed forwarded headers cannot bypass the isolated login rate limit\n');
  }
}

if (require.main === module) {
  main().catch(() => {
    // Never include bodies, passwords, bearer tokens, response errors or URLs.
    process.stderr.write('RELEASE_SMOKE_FAILED: check HTTPS, application readiness and protected fixture configuration\n');
    process.exitCode = 1;
  });
}

module.exports = { main, smokeConfiguration };
