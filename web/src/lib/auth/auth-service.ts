/**
 * AuthService — real authentication against the AssetX backend.
 * AUTH_MODE='real' uses the real backend + adapter mapping.
 * AUTH_MODE='mock' uses the P1 demo accounts (controlled dev fallback only).
 *
 * ADR-017: in cookie mode the refresh token never reaches JavaScript. The browser
 * attaches the HttpOnly cookie (`credentials: include`) and echoes the readable
 * CSRF cookie through the API client, so this service only keeps the access
 * token in memory and asks for a new one on boot and on 401.
 */
import { Session, LoginInput } from '@/types/auth';
import { ApiError, apiFetch, http } from '@/lib/api/client';
import {
  BackendLoginResponse,
  buildSessionFromLogin,
  buildSessionFromPayload,
  decodeJwtPayload,
  fetchTenantContext,
  isTokenExpired,
} from './auth-adapter';
import { isCookieMode, readCsrfToken } from './cookie-mode';
import { tokenStore } from './token-store';

export const AUTH_MODE = process.env.NEXT_PUBLIC_AUTH_MODE ?? 'real';

export async function realLogin(input: LoginInput): Promise<Session> {
  const res = await http.post<BackendLoginResponse>('/auth/login', { username: input.username, password: input.password });
  return buildSessionFromLogin(res);
}

let refreshPromise: Promise<Session | null> | null = null;

/** Two tabs share one cookie: give the winning rotation a moment to land. */
const COOKIE_REFRESH_RETRY_MS = 150;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => { setTimeout(resolve, ms); });
}

async function requestRefresh(): Promise<{ accessToken: string; refreshToken?: string }> {
  const cookieMode = isCookieMode();
  const body = cookieMode ? {} : { refreshToken: tokenStore.getRefresh() };
  try {
    return await apiFetch('/auth/refresh', { method: 'POST', body, skipAuthRefresh: true });
  } catch (error) {
    // A concurrent tab may have rotated the cookie between our read and our send.
    // Retry exactly once, after the cookie the winning tab set is visible.
    const lostRotationRace =
      cookieMode && error instanceof ApiError && error.status === 401 && readCsrfToken() !== null;
    if (!lostRotationRace) throw error;
    await delay(COOKIE_REFRESH_RETRY_MS);
    return apiFetch('/auth/refresh', { method: 'POST', body: {}, skipAuthRefresh: true });
  }
}

/** Rotate the session, sharing one in-flight refresh across callers. */
export function refreshSession(): Promise<Session | null> {
  if (refreshPromise) return refreshPromise;
  const cookieMode = isCookieMode();
  // Bearer mode cannot refresh without a stored token. Cookie mode needs no
  // readable token, but a readable CSRF cookie proves a session cookie may
  // exist; without it a refresh is a guaranteed 403, so skip the round-trip.
  if (cookieMode && readCsrfToken() === null) return Promise.resolve(null);
  if (!cookieMode && !tokenStore.getRefresh()) return Promise.resolve(null);

  refreshPromise = (async () => {
    try {
      const res = await requestRefresh();
      const payload = decodeJwtPayload(res.accessToken);
      tokenStore.set(res.accessToken, res.refreshToken ?? null);
      const tenant = cookieMode
        ? await fetchTenantContext(res.accessToken, payload.tenant_id ?? '')
        : undefined;
      return buildSessionFromPayload(res.accessToken, res.refreshToken ?? null, payload, tenant);
    } catch {
      // Refresh failed: never reuse a rejected refresh token.
      tokenStore.clear();
      return null;
    }
  })().finally(() => {
    refreshPromise = null;
  });

  return refreshPromise;
}

/**
 * Restore/refresh a session on page reload.
 * - Cookie mode: always ask the server; the HttpOnly cookie is the only copy.
 * - Bearer mode: reuse a still-valid stored access token, else refresh it.
 */
export async function restoreSessionFromStored(): Promise<Session | null> {
  if (isCookieMode()) return refreshSession();

  const accessToken = tokenStore.getAccess();
  const refreshToken = tokenStore.getRefresh();
  if (!accessToken) return null;

  if (!isTokenExpired(accessToken)) {
    return buildSessionFromPayload(accessToken, refreshToken, decodeJwtPayload(accessToken));
  }
  return refreshSession();
}

export async function realLogout(): Promise<void> {
  const token = tokenStore.getAccess();
  try {
    await http.post('/auth/logout', {}, token);
  } catch {
    /* best-effort logout */
  }
  tokenStore.clear();
}
