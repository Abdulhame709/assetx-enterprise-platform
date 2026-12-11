/**
 * F-6 browser verification (ADR-017): httpOnly refresh cookie + CSRF.
 *
 * This is the automated form of docs/F-6-Manual-Verification.md. It drives a real
 * Chromium (system Chrome by default) through login, reload, rotation, CSRF
 * rejection, parallel tabs, logout and the mobile Bearer contract, and asserts
 * the cookie attributes from the actual network response.
 *
 * Prerequisites (local, disposable environment only):
 *   1. Backend:  cd backend && npm run dev:offline
 *      with AUTH_COOKIE_MODE=only, AUTH_COOKIE_SECURE=true,
 *      CORS_ORIGIN=http://localhost:3000, PORT=3001.
 *      dev:offline seeds an in-memory PGlite database (admin / AdminPass123),
 *      so no real database is touched.
 *   2. Web:      cd web && NEXT_PUBLIC_AUTH_COOKIE_MODE=on \
 *      API_PROXY_TARGET=http://127.0.0.1:3001 npx next dev -p 3000
 *   3. playwright-core resolvable from here, plus Google Chrome installed.
 *   4. node ops/verification/f6-browser-check.js
 *
 * Chrome treats http://localhost as a trustworthy origin, so `Secure` and
 * `__Host-` cookies are exercised exactly as in production.
 *
 * Environment overrides: BASE_URL, CHROME_PATH, F6_USERNAME, F6_PASSWORD,
 * EVIDENCE_DIR.
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium, request } = require('playwright-core');

const BASE = process.env.BASE_URL || 'http://localhost:3000';
const CHROME =
  process.env.CHROME_PATH ||
  (process.platform === 'win32'
    ? 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    : '/usr/bin/google-chrome');
const EVIDENCE = process.env.EVIDENCE_DIR || path.join(process.env.TEMP || '/tmp', 'ax-f6-evidence');
const USER = process.env.F6_USERNAME || 'admin';
const PASS = process.env.F6_PASSWORD || 'AdminPass123';

fs.mkdirSync(EVIDENCE, { recursive: true });

const results = [];
const record = (id, title, pass, detail) => {
  results.push({ id, title, pass, detail });
  console.log(`${pass ? 'PASS' : 'FAIL'} ${id} ${title} :: ${detail}`);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cookieSnapshot(context) {
  const cookies = await context.cookies();
  const refresh =
    cookies.find((c) => c.name === '__Host-ax_refresh') || cookies.find((c) => c.name === 'ax_refresh');
  const csrf = cookies.find((c) => c.name === '__Host-ax_csrf') || cookies.find((c) => c.name === 'ax_csrf');
  return { cookies, refresh, csrf };
}

(async () => {
  const browser = await chromium.launch({
    executablePath: CHROME,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  const context = await browser.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const page = await context.newPage();

  const authResponses = [];
  context.on('response', async (res) => {
    const url = res.url();
    if (!url.includes('/api/auth/')) return;
    let headers = {};
    try {
      headers = await res.allHeaders();
    } catch {
      /* response may already be gone */
    }
    authResponses.push({ url, status: res.status(), method: res.request().method(), headers });
  });

  // ---------- 1. Login ----------
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  const envInfo = await page.evaluate(() => ({ protocol: location.protocol, secure: window.isSecureContext }));
  record(
    '0a',
    'origin is a secure context',
    envInfo.secure,
    `protocol=${envInfo.protocol} isSecureContext=${envInfo.secure}`,
  );
  // Wait for React to attach before clicking: over a tunnel the first paint can
  // arrive well before hydration, and a native form submit would never log in.
  await page.waitForFunction(
    () => {
      const form = document.querySelector('form');
      return !!form && Object.keys(form).some((key) => key.startsWith('__react'));
    },
    null,
    { timeout: 60_000 },
  );
  await page.fill('input[autocomplete="username"]', USER);
  await page.fill('input[type="password"]', PASS);
  await Promise.all([
    page.waitForURL('**/dashboard', { timeout: 90_000 }),
    page.click('button[type="submit"]'),
  ]);
  await sleep(1500);
  await page.screenshot({ path: path.join(EVIDENCE, '01-dashboard-after-login.png') });

  const loginResponse = authResponses.find((r) => r.url.endsWith('/api/auth/login'));
  const setCookie = loginResponse?.headers?.['set-cookie'] || '';

  // A separate browser-shaped API login proves the body contract.
  const webApi = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const webLogin = await webApi.post('/api/auth/login', {
    headers: { 'Content-Type': 'application/json', Origin: BASE },
    data: { username: USER, password: PASS },
  });
  const webLoginJson = await webLogin.json().catch(() => null);
  record(
    '1e',
    'web login body has no refreshToken',
    webLogin.status() === 201 && !!webLoginJson?.accessToken && !('refreshToken' in (webLoginJson || {})),
    `status=${webLogin.status()} keys=${Object.keys(webLoginJson || {}).join(',')}`,
  );
  await webApi.dispose();

  const hasRefreshCookie = /__Host-ax_refresh=/.test(setCookie);
  const refreshHttpOnly = /__Host-ax_refresh=[^;]+;[\s\S]*?HttpOnly/.test(setCookie);
  const refreshSecure = /__Host-ax_refresh=/.test(setCookie) && /Secure/.test(setCookie);
  const refreshSameSite = /__Host-ax_refresh=[^;]+;[\s\S]*?SameSite=Lax/.test(setCookie);
  const csrfIsHttpOnly = /__Host-ax_csrf=[^;]+;[^\n]*HttpOnly/.test(setCookie);

  record('1a', 'login returns 201', loginResponse?.status === 201, `status=${loginResponse?.status}`);
  record(
    '1b',
    'refresh cookie is __Host- + HttpOnly + Secure + SameSite=Lax',
    hasRefreshCookie && refreshHttpOnly && refreshSecure && refreshSameSite,
    `host=${hasRefreshCookie} httpOnly=${refreshHttpOnly} secure=${refreshSecure} sameSite=${refreshSameSite}`,
  );
  record('1c', 'CSRF cookie is readable (no HttpOnly)', /__Host-ax_csrf=/.test(setCookie) && !csrfIsHttpOnly, 'csrf cookie readable');
  record(
    '1d',
    'login response is not cacheable',
    (loginResponse?.headers?.['cache-control'] || '').includes('no-store'),
    `cache-control=${loginResponse?.headers?.['cache-control']}`,
  );

  // ---------- 2. Storage / JS visibility ----------
  const cookieJar1 = await cookieSnapshot(context);
  const jsVisible = await page.evaluate(() => ({
    cookie: document.cookie,
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }));
  record('2a', 'refresh cookie present in browser jar', !!cookieJar1.refresh, cookieJar1.refresh ? 'present' : 'missing');
  record('2b', 'JS cannot see refresh cookie', !jsVisible.cookie.includes('ax_refresh'), 'refresh hidden');
  record('2c', 'JS can see CSRF cookie', jsVisible.cookie.includes('ax_csrf'), 'csrf visible');
  const tokenKeys = jsVisible.local.concat(jsVisible.session).filter((k) => /token|session|auth/i.test(k));
  record('2d', 'no auth tokens in local/session storage', tokenKeys.length === 0, `keys=${JSON.stringify(jsVisible.local)}`);
  await page.screenshot({ path: path.join(EVIDENCE, '02-dashboard.png') });

  // ---------- 3. Reload / refresh ----------
  const beforeReload = {
    refresh: cookieJar1.refresh?.value,
    count: authResponses.filter((r) => r.url.endsWith('/auth/refresh')).length,
  };
  await page.reload({ waitUntil: 'domcontentloaded' });
  await sleep(3500);
  const refreshes = authResponses.filter((r) => r.url.endsWith('/auth/refresh'));
  const cookieJar2 = await cookieSnapshot(context);
  record('3a', 'reload keeps the session', page.url().includes('/dashboard'), `url=${page.url()}`);
  record('3b', 'reload calls refresh endpoint', refreshes.length > beforeReload.count, `refreshCalls=${refreshes.length}`);
  record(
    '3c',
    'refresh rotates the refresh cookie',
    !!cookieJar2.refresh && cookieJar2.refresh.value !== beforeReload.refresh,
    'value changed',
  );
  record(
    '3d',
    'CSRF token stays stable across rotation',
    !!cookieJar2.csrf && cookieJar2.csrf.value === cookieJar1.csrf?.value,
    'stable',
  );
  await page.screenshot({ path: path.join(EVIDENCE, '03-after-reload.png') });

  // ---------- 4. CSRF negative + positive ----------
  const csrfNeg = await page.evaluate(async () => {
    const r = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
    return { status: r.status, body: (await r.text()).slice(0, 200) };
  });
  record(
    '4a',
    'refresh without CSRF header is rejected',
    csrfNeg.status === 403 && csrfNeg.body.includes('CSRF_INVALID'),
    `status=${csrfNeg.status}`,
  );

  const csrfPos = await page.evaluate(async () => {
    const csrf = document.cookie
      .split('; ')
      .find((c) => c.startsWith('__Host-ax_csrf=') || c.startsWith('ax_csrf='));
    const value = csrf ? decodeURIComponent(csrf.split('=').slice(1).join('=')) : '';
    const r = await fetch('/api/auth/refresh', {
      method: 'POST',
      credentials: 'include',
      headers: { 'X-CSRF-Token': value },
    });
    const json = await r.json().catch(() => null);
    return { status: r.status, hasAccess: !!json?.accessToken };
  });
  record('4b', 'refresh with CSRF header succeeds', csrfPos.status === 201 && csrfPos.hasAccess, `status=${csrfPos.status}`);

  // ---------- 5. Two tabs ----------
  const page2 = await context.newPage();
  await page2.goto('/dashboard', { waitUntil: 'domcontentloaded' });
  await sleep(2500);
  await Promise.all([
    page.reload({ waitUntil: 'domcontentloaded' }),
    page2.reload({ waitUntil: 'domcontentloaded' }),
  ]);
  await sleep(4000);
  record(
    '5',
    'parallel tabs stay signed in',
    page.url().includes('/dashboard') && page2.url().includes('/dashboard'),
    `tab1=${page.url()} tab2=${page2.url()}`,
  );
  await page2.close();

  // ---------- 6. Logout ----------
  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
  await sleep(1500);
  await page.click('button[aria-haspopup="menu"]');
  await sleep(400);
  await page.getByRole('menuitem').last().click();
  await sleep(2500);
  const jar3 = await cookieSnapshot(context);
  record('6a', 'logout returns the user to the login page', page.url().includes('/login'), `url=${page.url()}`);
  record('6b', 'logout clears both cookies', !jar3.refresh && !jar3.csrf, 'cookies cleared');
  const refreshAfterLogout = await page.evaluate(async () => {
    const r = await fetch('/api/auth/refresh', { method: 'POST', credentials: 'include' });
    return { status: r.status };
  });
  record(
    '6c',
    'refresh after logout is rejected',
    refreshAfterLogout.status === 401 || refreshAfterLogout.status === 403,
    `status=${refreshAfterLogout.status}`,
  );
  await page.screenshot({ path: path.join(EVIDENCE, '06-after-logout.png') });

  // ---------- 7. Mobile contract ----------
  const mobileApi = await request.newContext({ baseURL: BASE, ignoreHTTPSErrors: true });
  const mobileHeaders = { 'X-Client': 'mobile', 'Content-Type': 'application/json', Origin: BASE };
  const mobileLogin = await mobileApi.post('/api/auth/login', {
    headers: mobileHeaders,
    data: { username: USER, password: PASS },
  });
  const mobileJson = await mobileLogin.json().catch(() => null);
  record('7a', 'mobile login returns refreshToken in body', !!mobileJson?.refreshToken, `status=${mobileLogin.status()}`);
  record(
    '7b',
    'mobile login sets no refresh cookie',
    !(mobileLogin.headers()['set-cookie'] || '').includes('__Host-ax_refresh'),
    `set-cookie=${mobileLogin.headers()['set-cookie'] ? 'present' : 'none'}`,
  );
  const mobileRefresh = await mobileApi.post('/api/auth/refresh', {
    headers: mobileHeaders,
    data: { refreshToken: mobileJson?.refreshToken },
  });
  const mobileRefreshJson = await mobileRefresh.json().catch(() => null);
  record(
    '7c',
    'mobile refresh returns a new pair',
    mobileRefresh.status() === 201 && !!mobileRefreshJson?.accessToken,
    `status=${mobileRefresh.status()}`,
  );
  await mobileApi.dispose();

  // ---------- 8. Summary (no token values are written) ----------
  const summary = {
    base: BASE,
    when: new Date().toISOString(),
    passed: results.filter((r) => r.pass).length,
    failed: results.filter((r) => !r.pass).length,
    results,
    evidence: EVIDENCE,
  };
  fs.writeFileSync(path.join(EVIDENCE, 'summary.json'), JSON.stringify(summary, null, 2));
  console.log('\nSUMMARY', JSON.stringify({ passed: summary.passed, failed: summary.failed, evidence: EVIDENCE }));
  await browser.close();
  process.exit(summary.failed === 0 ? 0 : 1);
})().catch((error) => {
  console.error('FATAL', error);
  process.exit(2);
});
