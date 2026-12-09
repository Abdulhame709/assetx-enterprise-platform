/**
 * E2E — cookie mode for the web client (ADR-017 / finding F-6).
 * Boots the real app over PGlite and talks HTTP, so the checks cover the actual
 * controller, guards, validation pipe and exception filter.
 */
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import * as http from 'http';
import { PGlite } from '@electric-sql/pglite';
import { AppModule } from '../src/app.module';
import { DATABASE_PORT } from '../src/core/ports/tokens';
import { HttpExceptionFilter } from '../src/common/http/http-exception.filter';
import { PGliteDatabase } from '../src/infrastructure/database/pglite.database';
import { initLocalDatabase } from '../src/bootstrap/db-init';

const ORIGIN = 'https://app.test';
const REFRESH = '__Host-ax_refresh';
const CSRF = '__Host-ax_csrf';

const ENV_KEYS = [
  'AUTH_COOKIE_MODE',
  'AUTH_COOKIE_SECURE',
  'AUTH_ALLOW_BODY_REFRESH',
  'AUTH_REFRESH_REUSE_GRACE_SECONDS',
  'CORS_ORIGIN',
] as const;

interface ResponseData {
  status: number;
  json: any;
  setCookies: string[];
  headers: http.IncomingHttpHeaders;
}

function setCookie(cookies: string[], name: string): { value: string; line: string } | null {
  const line = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  if (!line) return null;
  const end = line.indexOf(';');
  return { value: line.slice(name.length + 1, end < 0 ? undefined : end), line };
}

describe('Auth cookie mode — E2E', () => {
  const saved = new Map<string, string | undefined>();
  let app: INestApplication;
  let baseUrl: string;
  let jar: { refresh: string; csrf: string; accessToken: string };

  beforeAll(async () => {
    for (const key of ENV_KEYS) saved.set(key, process.env[key]);
    process.env.AUTH_COOKIE_MODE = 'only';
    process.env.AUTH_COOKIE_SECURE = 'true';
    process.env.CORS_ORIGIN = ORIGIN;
    delete process.env.AUTH_ALLOW_BODY_REFRESH;
    delete process.env.AUTH_REFRESH_REUSE_GRACE_SECONDS;

    const pg = new PGlite();
    await initLocalDatabase(pg);
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DATABASE_PORT)
      .useValue(new PGliteDatabase(pg))
      .compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(
      new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.init();
    await app.listen(0);
    baseUrl = `http://127.0.0.1:${(app.getHttpServer().address() as { port: number }).port}`;
  });

  afterAll(async () => {
    await app.close();
    for (const key of ENV_KEYS) {
      const value = saved.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  function restoreEnv(key: (typeof ENV_KEYS)[number], value: string | undefined): void {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }

  function request(
    method: string,
    path: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<ResponseData> {
    return new Promise((resolve, reject) => {
      const data = options.body === undefined ? null : JSON.stringify(options.body);
      const req = http.request(
        `${baseUrl}${path}`,
        {
          method,
          headers: {
            'Content-Type': 'application/json',
            ...options.headers,
          },
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => {
            let json: any = null;
            try {
              json = JSON.parse(body);
            } catch {
              json = body;
            }
            resolve({
              status: res.statusCode ?? 0,
              json,
              setCookies: (res.headers['set-cookie'] as string[] | undefined) ?? [],
              headers: res.headers,
            });
          });
        },
      );
      req.on('error', reject);
      if (data) req.write(data);
      req.end();
    });
  }

  function login(username: string, password: string, headers: Record<string, string> = {}) {
    return request('POST', '/auth/login', { body: { username, password }, headers });
  }

  function cookieHeaders(cookies = jar): Record<string, string> {
    return { Cookie: `${REFRESH}=${cookies.refresh}; ${CSRF}=${cookies.csrf}` };
  }

  it('only mode: login sets HttpOnly refresh + readable CSRF cookies and hides the refresh token', async () => {
    const res = await login('admin', 'AdminPass123', { Origin: ORIGIN });

    expect(res.status).toBe(201);
    expect(res.json.accessToken).toEqual(expect.any(String));
    expect(res.json.refreshToken).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');

    const refresh = setCookie(res.setCookies, REFRESH);
    const csrf = setCookie(res.setCookies, CSRF);
    expect(refresh).not.toBeNull();
    expect(csrf).not.toBeNull();
    expect(refresh!.line).toContain('HttpOnly');
    expect(refresh!.line).toContain('Secure');
    expect(refresh!.line).toContain('SameSite=Lax');
    expect(refresh!.line).toContain('Path=/');
    expect(refresh!.line).toContain('Max-Age=604800');
    expect(csrf!.line).not.toContain('HttpOnly');
    expect(csrf!.line).toContain('Secure');

    jar = { refresh: refresh!.value, csrf: csrf!.value, accessToken: res.json.accessToken };
  });

  it('rotates the refresh cookie and rejects the previous cookie', async () => {
    const first = jar;
    const res = await request('POST', '/auth/refresh', {
      headers: { Origin: ORIGIN, 'X-CSRF-Token': jar.csrf, ...cookieHeaders() },
    });

    expect(res.status).toBe(201);
    expect(res.json.accessToken).toEqual(expect.any(String));
    expect(res.json.refreshToken).toBeUndefined();
    expect(res.headers['cache-control']).toBe('no-store');

    const rotated = setCookie(res.setCookies, REFRESH);
    expect(rotated).not.toBeNull();
    expect(rotated!.value).not.toBe(first.refresh);
    // The CSRF value stays stable so parallel tabs keep a matching pair.
    expect(setCookie(res.setCookies, CSRF)!.value).toBe(first.csrf);

    jar = { ...jar, refresh: rotated!.value };

    const replay = await request('POST', '/auth/refresh', {
      headers: { Origin: ORIGIN, 'X-CSRF-Token': first.csrf, ...cookieHeaders(first) },
    });
    expect(replay.status).toBe(401);
  });

  it('rejects a cookie refresh without the CSRF header', async () => {
    const res = await request('POST', '/auth/refresh', {
      headers: { Origin: ORIGIN, ...cookieHeaders() },
    });

    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('CSRF_INVALID');
  });

  it('rejects a cookie refresh from a foreign origin', async () => {
    const res = await request('POST', '/auth/refresh', {
      headers: { Origin: 'https://evil.test', 'X-CSRF-Token': jar.csrf, ...cookieHeaders() },
    });

    expect(res.status).toBe(403);
    expect(res.json.error.code).toBe('CSRF_INVALID');
  });

  it('rejects a browser body refresh while only mode is enforced', async () => {
    const res = await request('POST', '/auth/refresh', {
      body: { refreshToken: 'x'.repeat(40) },
      headers: { Origin: ORIGIN },
    });

    expect(res.status).toBe(401);
  });

  it('keeps the mobile Bearer contract: login and body refresh still return a refresh token', async () => {
    const mobile = await login('admin', 'AdminPass123', { 'X-Client': 'mobile' });
    expect(mobile.status).toBe(201);
    expect(mobile.json.refreshToken).toEqual(expect.any(String));
    expect(mobile.setCookies).toHaveLength(0);

    const refreshed = await request('POST', '/auth/refresh', {
      body: { refreshToken: mobile.json.refreshToken },
      headers: { 'X-Client': 'mobile' },
    });
    expect(refreshed.status).toBe(201);
    expect(refreshed.json.accessToken).toEqual(expect.any(String));
    expect(refreshed.json.refreshToken).toEqual(expect.any(String));
    expect(refreshed.json.refreshToken).not.toBe(mobile.json.refreshToken);
    expect(refreshed.setCookies).toHaveLength(0);
  });

  it('logout clears both cookies and revokes the cookie session', async () => {
    const res = await request('POST', '/auth/logout', {
      headers: { Origin: ORIGIN, Authorization: `Bearer ${jar.accessToken}`, ...cookieHeaders() },
    });

    expect(res.status).toBe(201);
    const refresh = setCookie(res.setCookies, REFRESH);
    const csrf = setCookie(res.setCookies, CSRF);
    expect(refresh?.line).toContain('Expires=Thu, 01 Jan 1970');
    expect(csrf?.line).toContain('Expires=Thu, 01 Jan 1970');

    const after = await request('POST', '/auth/refresh', {
      headers: { Origin: ORIGIN, 'X-CSRF-Token': jar.csrf, ...cookieHeaders() },
    });
    expect(after.status).toBe(401);
  });

  it('honours AUTH_ALLOW_BODY_REFRESH=false for native clients', async () => {
    const mobile = await login('admin', 'AdminPass123', { 'X-Client': 'mobile' });
    const savedFlag = process.env.AUTH_ALLOW_BODY_REFRESH;
    process.env.AUTH_ALLOW_BODY_REFRESH = 'false';
    try {
      const res = await request('POST', '/auth/refresh', {
        body: { refreshToken: mobile.json.refreshToken },
        headers: { 'X-Client': 'mobile' },
      });
      expect(res.status).toBe(401);
    } finally {
      restoreEnv('AUTH_ALLOW_BODY_REFRESH', savedFlag);
    }
  });

  it('dual mode keeps the token in the body while also setting cookies', async () => {
    const savedMode = process.env.AUTH_COOKIE_MODE;
    process.env.AUTH_COOKIE_MODE = 'dual';
    try {
      const res = await login('admin', 'AdminPass123', { Origin: ORIGIN });
      expect(res.status).toBe(201);
      expect(res.json.refreshToken).toEqual(expect.any(String));
      expect(setCookie(res.setCookies, REFRESH)).not.toBeNull();
    } finally {
      restoreEnv('AUTH_COOKIE_MODE', savedMode);
    }
  });

  it('off mode keeps the original Bearer contract without cookies', async () => {
    const savedMode = process.env.AUTH_COOKIE_MODE;
    process.env.AUTH_COOKIE_MODE = 'off';
    try {
      const res = await login('admin', 'AdminPass123');
      expect(res.status).toBe(201);
      expect(res.json.refreshToken).toEqual(expect.any(String));
      expect(res.setCookies).toHaveLength(0);
    } finally {
      restoreEnv('AUTH_COOKIE_MODE', savedMode);
    }
  });
});
