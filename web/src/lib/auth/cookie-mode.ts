/**
 * Cookie-mode switch (ADR-017, finding F-6) shared by the token store, the API
 * client and the session provider.
 *
 * `NEXT_PUBLIC_*` values are inlined by Next at build time, so this flag is a
 * deployment-wide setting. It must match the backend's `AUTH_COOKIE_MODE`:
 * web `on` requires the backend to run `dual` or `only` behind the same site.
 */
export function isCookieMode(): boolean {
  return (process.env.NEXT_PUBLIC_AUTH_COOKIE_MODE ?? '').trim().toLowerCase() === 'on';
}

/** Secure deployments use the `__Host-` prefix; local plain-HTTP dev drops it. */
const CSRF_COOKIE_NAMES = ['__Host-ax_csrf', 'ax_csrf'];

function readBrowserCookie(name: string): string | null {
  if (typeof document === 'undefined' || !document.cookie) return null;
  for (const part of document.cookie.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() !== name) continue;
    const raw = part.slice(index + 1).trim();
    try {
      return decodeURIComponent(raw);
    } catch {
      return raw;
    }
  }
  return null;
}

/**
 * The double-submit token is the only auth cookie JavaScript may read. Its
 * presence also tells the refresh logic that a session cookie may exist.
 */
export function readCsrfToken(): string | null {
  for (const name of CSRF_COOKIE_NAMES) {
    const value = readBrowserCookie(name);
    if (value) return value;
  }
  return null;
}
