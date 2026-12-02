/**
 * AuthService — real authentication against the AssetX backend.
 * AUTH_MODE='real' uses the real backend + adapter mapping.
 * AUTH_MODE='mock' uses the P1 demo accounts (controlled dev fallback only).
 */
import { Session, LoginInput } from '@/types/auth';
import { apiFetch, http } from '@/lib/api/client';
import { BackendLoginResponse, buildSessionFromLogin, buildSessionFromPayload, decodeJwtPayload, isTokenExpired } from './auth-adapter';
import { tokenStore } from './token-store';

export const AUTH_MODE = process.env.NEXT_PUBLIC_AUTH_MODE ?? 'real';

export async function realLogin(input: LoginInput): Promise<Session> {
  const res = await http.post<BackendLoginResponse>('/auth/login', { username: input.username, password: input.password });
  return buildSessionFromLogin(res);
}

let refreshPromise: Promise<Session | null> | null = null;

/** Rotate the stored token pair, sharing one in-flight refresh across callers. */
export function refreshSession(): Promise<Session | null> {
  if (refreshPromise) return refreshPromise;
  const refreshToken = tokenStore.getRefresh();
  if (!refreshToken) return Promise.resolve(null);

  refreshPromise = (async () => {
    try {
      const res = await apiFetch<{ accessToken: string; refreshToken: string }>('/auth/refresh', {
        method: 'POST',
        body: { refreshToken },
        skipAuthRefresh: true,
      });
      const payload = decodeJwtPayload(res.accessToken);
      tokenStore.set(res.accessToken, res.refreshToken);
      return buildSessionFromPayload(res.accessToken, res.refreshToken, payload);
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
 * Restore/refresh a persisted session on page reload.
 * - If the stored access token is still valid, rehydrate from it.
 * - If it is expired (or expiring), attempt a refresh; on failure, return null
 *   so the caller logs the user out (expired session handling).
 */
export async function restoreSessionFromStored(): Promise<Session | null> {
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
