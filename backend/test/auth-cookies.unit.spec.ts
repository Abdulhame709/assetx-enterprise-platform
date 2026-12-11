import type { Response } from 'express';
import {
  AUTH_COOKIE_MAX_AGE_MS,
  allowedOrigins,
  assertCsrfToken,
  assertTrustedOrigin,
  authCookieSettings,
  bodyRefreshAllowed,
  clearAuthCookies,
  constantTimeEquals,
  generateCsrfToken,
  isNativeClient,
  parseCookies,
  readCookie,
  resolveAuthCookieMode,
  setAuthCookies,
} from '../src/api/auth/auth-cookies';

type FakeResponse = Response & {
  sent: { name: string; value: string; options: Record<string, unknown> }[];
  cleared: { name: string; options: Record<string, unknown> }[];
};

function fakeResponse(): FakeResponse {
  const sent: FakeResponse['sent'] = [];
  const cleared: FakeResponse['cleared'] = [];
  return {
    sent,
    cleared,
    cookie(name: string, value: string, options: Record<string, unknown>) {
      sent.push({ name, value, options });
      return this;
    },
    clearCookie(name: string, options: Record<string, unknown>) {
      cleared.push({ name, options });
      return this;
    },
  } as unknown as FakeResponse;
}

function env(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return values as NodeJS.ProcessEnv;
}

describe('auth cookie settings', () => {
  it('is off by default and accepts only the three documented modes', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(resolveAuthCookieMode(undefined)).toBe('off');
      expect(resolveAuthCookieMode('')).toBe('off');
      expect(resolveAuthCookieMode(' DUAL ')).toBe('dual');
      expect(resolveAuthCookieMode('only')).toBe('only');
      expect(resolveAuthCookieMode('true')).toBe('off');
    } finally {
      warn.mockRestore();
    }
  });

  it('uses __Host- names only when the cookie is Secure', () => {
    expect(authCookieSettings(env({ AUTH_COOKIE_MODE: 'only', AUTH_COOKIE_SECURE: 'true' }))).toMatchObject({
      mode: 'only',
      secure: true,
      refreshName: '__Host-ax_refresh',
      csrfName: '__Host-ax_csrf',
      maxAgeMs: AUTH_COOKIE_MAX_AGE_MS,
    });
    const local = authCookieSettings(env({ AUTH_COOKIE_MODE: 'dual', AUTH_COOKIE_SECURE: 'false' }));
    expect(local.secure).toBe(false);
    expect(local.refreshName).toBe('ax_refresh');
    expect(local.csrfName).toBe('ax_csrf');
  });

  it('defaults Secure on in production only', () => {
    expect(authCookieSettings(env({ NODE_ENV: 'production' })).secure).toBe(true);
    expect(authCookieSettings(env({ NODE_ENV: 'development' })).secure).toBe(false);
    expect(authCookieSettings(env({ NODE_ENV: 'production', AUTH_COOKIE_SECURE: 'false' })).secure).toBe(false);
  });
});

describe('cookie parsing', () => {
  it('parses a Cookie header, decodes values and keeps the first duplicate', () => {
    const jar = parseCookies('a=1; b=hello%20world; a=2; broken; c=');
    expect(jar).toEqual({ a: '1', b: 'hello world', c: '' });
  });

  it('reads a named cookie and treats an empty value as absent', () => {
    expect(readCookie('ax_refresh=token.value', 'ax_refresh')).toBe('token.value');
    expect(readCookie('ax_refresh=', 'ax_refresh')).toBeNull();
    expect(readCookie(undefined, 'ax_refresh')).toBeNull();
  });
});

describe('CSRF and origin checks', () => {
  const settings = authCookieSettings(env({ AUTH_COOKIE_SECURE: 'false' }));

  it('compares tokens in constant time', () => {
    expect(constantTimeEquals('same-token', 'same-token')).toBe(true);
    expect(constantTimeEquals('same-token', 'other-token')).toBe(false);
    expect(constantTimeEquals('short', 'short-but-longer')).toBe(false);
  });

  it('generates distinct unguessable tokens', () => {
    const first = generateCsrfToken();
    const second = generateCsrfToken();
    expect(first).not.toBe(second);
    expect(first).toMatch(/^[A-Za-z0-9_-]{40,}$/);
  });

  it('accepts a matching double-submit pair and rejects missing or mismatched ones', () => {
    expect(assertCsrfToken('ax_csrf=token', 'token', settings)).toBe('token');
    expect(() => assertCsrfToken('ax_csrf=token', undefined, settings)).toThrow('CSRF_INVALID');
    expect(() => assertCsrfToken('ax_csrf=token', 'other', settings)).toThrow('CSRF_INVALID');
    expect(() => assertCsrfToken('', 'token', settings)).toThrow('CSRF_INVALID');
  });

  it('accepts an allow-listed Origin and rejects missing or foreign ones', () => {
    const cors = env({ CORS_ORIGIN: 'https://app.example, https://staging.example/' });
    expect(allowedOrigins(cors)).toEqual(['https://app.example', 'https://staging.example']);
    expect(() => assertTrustedOrigin({ origin: 'https://app.example/' }, cors)).not.toThrow();
    expect(() => assertTrustedOrigin({ origin: 'https://evil.example' }, cors)).toThrow('CSRF_INVALID');
    expect(() => assertTrustedOrigin({}, cors)).toThrow('CSRF_INVALID');
  });

  it('identifies native clients and honours AUTH_ALLOW_BODY_REFRESH', () => {
    expect(isNativeClient('mobile')).toBe(true);
    expect(isNativeClient(['MOBILE'])).toBe(true);
    expect(isNativeClient('web')).toBe(false);
    expect(isNativeClient(undefined)).toBe(false);
    expect(bodyRefreshAllowed(undefined)).toBe(true);
    expect(bodyRefreshAllowed('false')).toBe(false);
    expect(bodyRefreshAllowed('0')).toBe(false);
    expect(bodyRefreshAllowed('true')).toBe(true);
  });
});

describe('cookie emission', () => {
  it('sets an HttpOnly refresh cookie and a readable CSRF cookie', () => {
    const settings = authCookieSettings(env({ AUTH_COOKIE_MODE: 'only', AUTH_COOKIE_SECURE: 'true' }));
    const res = fakeResponse();

    setAuthCookies(res, settings, 'refresh-token', 'csrf-token');

    expect(res.sent).toHaveLength(2);
    expect(res.sent[0]).toEqual({
      name: '__Host-ax_refresh',
      value: 'refresh-token',
      options: {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: AUTH_COOKIE_MAX_AGE_MS,
      },
    });
    expect(res.sent[1]).toEqual({
      name: '__Host-ax_csrf',
      value: 'csrf-token',
      options: {
        httpOnly: false,
        secure: true,
        sameSite: 'lax',
        path: '/',
        maxAge: AUTH_COOKIE_MAX_AGE_MS,
      },
    });
  });

  it('clears both cookies with matching security attributes', () => {
    const settings = authCookieSettings(env({ AUTH_COOKIE_MODE: 'dual', AUTH_COOKIE_SECURE: 'false' }));
    const res = fakeResponse();

    clearAuthCookies(res, settings);

    expect(res.cleared).toEqual([
      { name: 'ax_refresh', options: { httpOnly: true, secure: false, sameSite: 'lax', path: '/' } },
      { name: 'ax_csrf', options: { httpOnly: false, secure: false, sameSite: 'lax', path: '/' } },
    ]);
  });
});
