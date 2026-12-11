/**
 * httpOnly refresh-cookie helpers (ADR-017, finding F-6).
 *
 * The web client keeps only a short-lived access token in memory; the refresh
 * token lives in an `HttpOnly` cookie that JavaScript cannot read. Every
 * cookie-authenticated refresh also carries a double-submit CSRF token and an
 * explicit same-origin `Origin` check.
 *
 * Design notes:
 * - The `__Host-` prefix is only emitted with `Secure`, because browsers reject a
 *   prefixed cookie without it. Local development over plain HTTP therefore uses
 *   the unprefixed `ax_*` names (same code path, no silent downgrade in staging).
 * - Cookies are read from the raw `Cookie` header. A dedicated parser middleware
 *   would add a dependency for one small, fully tested function; signed cookies
 *   are not used because the JWT is already signed.
 */
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import type { Response } from 'express';

export type AuthCookieMode = 'off' | 'dual' | 'only';

/** Matches `AuthService`'s refresh-session lifetime (7 days). */
export const AUTH_COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface AuthCookieSettings {
  mode: AuthCookieMode;
  secure: boolean;
  refreshName: string;
  csrfName: string;
  maxAgeMs: number;
}

const VALID_MODES: readonly AuthCookieMode[] = ['off', 'dual', 'only'];
let warnedMode: string | null = null;

function trimEnv(value: string | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** `AUTH_COOKIE_MODE=off|dual|only`. Unknown values fail safe to `off` loudly. */
export function resolveAuthCookieMode(value = process.env.AUTH_COOKIE_MODE): AuthCookieMode {
  const normalized = trimEnv(value);
  if (!normalized) return 'off';
  if (VALID_MODES.includes(normalized as AuthCookieMode)) return normalized as AuthCookieMode;
  if (warnedMode !== normalized) {
    warnedMode = normalized;
    // eslint-disable-next-line no-console
    console.warn(`[auth] Ignoring invalid AUTH_COOKIE_MODE=${JSON.stringify(value)}; using "off".`);
  }
  return 'off';
}

/**
 * `AUTH_COOKIE_SECURE` defaults to true only in production. Staging and
 * production must run over HTTPS, so the default there must stay `true`.
 */
export function resolveAuthCookieSecure(
  value = process.env.AUTH_COOKIE_SECURE,
  nodeEnv = process.env.NODE_ENV,
): boolean {
  const normalized = trimEnv(value);
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  return nodeEnv === 'production';
}

export function authCookieSettings(env: NodeJS.ProcessEnv = process.env): AuthCookieSettings {
  const secure = resolveAuthCookieSecure(env.AUTH_COOKIE_SECURE, env.NODE_ENV ?? process.env.NODE_ENV);
  const prefix = secure ? '__Host-' : '';
  return {
    mode: resolveAuthCookieMode(env.AUTH_COOKIE_MODE),
    secure,
    refreshName: `${prefix}ax_refresh`,
    csrfName: `${prefix}ax_csrf`,
    maxAgeMs: AUTH_COOKIE_MAX_AGE_MS,
  };
}

function firstHeaderValue(value: string | string[] | undefined | null): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return (raw ?? '').trim();
}

/** Native apps keep the Bearer/body-refresh contract; browsers use cookies. */
export function isNativeClient(value: string | string[] | undefined | null): boolean {
  return firstHeaderValue(value).toLowerCase() === 'mobile';
}

/** `AUTH_ALLOW_BODY_REFRESH=false` disables token-in-body refresh entirely. */
export function bodyRefreshAllowed(value = process.env.AUTH_ALLOW_BODY_REFRESH): boolean {
  const normalized = trimEnv(value);
  return !(normalized === 'false' || normalized === '0' || normalized === 'no');
}

export function parseCookies(header: string | string[] | undefined | null): Record<string, string> {
  const raw = Array.isArray(header) ? header.join(';') : header;
  const jar: Record<string, string> = {};
  if (!raw) return jar;
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index < 1) continue;
    const name = part.slice(0, index).trim();
    if (!name || name in jar) continue;
    const rawValue = part.slice(index + 1).trim();
    let value = rawValue;
    try {
      value = decodeURIComponent(rawValue);
    } catch {
      /* keep the raw value if it is not valid percent-encoding */
    }
    jar[name] = value;
  }
  return jar;
}

export function readCookie(header: string | string[] | undefined | null, name: string): string | null {
  const value = parseCookies(header)[name];
  return value === undefined || value === '' ? null : value;
}

/** Constant-time comparison for the double-submit CSRF pair. */
export function constantTimeEquals(left: string, right: string): boolean {
  const a = createHash('sha256').update(left, 'utf8').digest();
  const b = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(a, b);
}

export function generateCsrfToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Allowed browser origins, from the same `CORS_ORIGIN` list as the CORS layer. */
export function allowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return (env.CORS_ORIGIN ?? 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

/**
 * A cookie-authenticated state change must come from an allow-listed origin.
 * Native clients send no `Origin` and never reach this check.
 */
export function assertTrustedOrigin(
  headers: { origin?: string | string[] },
  env: NodeJS.ProcessEnv = process.env,
): void {
  const origin = firstHeaderValue(headers.origin).replace(/\/+$/, '');
  if (!origin || !allowedOrigins(env).includes(origin)) throw new Error('CSRF_INVALID');
}

/**
 * Verify the double-submit token and return the cookie value so the caller can
 * re-issue the same value (rotating it on every refresh would break parallel tabs).
 */
export function assertCsrfToken(
  cookieHeader: string | string[] | undefined | null,
  headerValue: string | string[] | undefined | null,
  settings: AuthCookieSettings,
): string {
  const cookie = readCookie(cookieHeader, settings.csrfName);
  const header = firstHeaderValue(headerValue);
  if (!cookie || !header || !constantTimeEquals(cookie, header)) throw new Error('CSRF_INVALID');
  return cookie;
}

function cookieOptions(settings: AuthCookieSettings, httpOnly: boolean) {
  return {
    httpOnly,
    secure: settings.secure,
    sameSite: 'lax' as const,
    path: '/',
    maxAge: settings.maxAgeMs,
  };
}

export function setAuthCookies(
  res: Response,
  settings: AuthCookieSettings,
  refreshToken: string,
  csrfToken: string,
): void {
  res.cookie(settings.refreshName, refreshToken, cookieOptions(settings, true));
  res.cookie(settings.csrfName, csrfToken, cookieOptions(settings, false));
}

export function clearAuthCookies(res: Response, settings: AuthCookieSettings): void {
  res.clearCookie(settings.refreshName, {
    httpOnly: true,
    secure: settings.secure,
    sameSite: 'lax',
    path: '/',
  });
  res.clearCookie(settings.csrfName, {
    httpOnly: false,
    secure: settings.secure,
    sameSite: 'lax',
    path: '/',
  });
}
