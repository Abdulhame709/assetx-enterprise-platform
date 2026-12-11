/**
 * Token store (Phase PRE-P3.1 · ADR-017).
 *
 * Bearer mode keeps the access token in memory and mirrors both tokens to
 * localStorage for the preview/rollout path. Cookie mode is memory-only: the
 * refresh token lives in an HttpOnly cookie that JavaScript cannot read, and the
 * access token disappears on reload (one refresh happens on boot).
 *
 * Legacy keys are always removed so an upgrade cannot leave a 7-day token in
 * web storage after the switch to cookies.
 */
import { isCookieMode } from './cookie-mode';

const ACCESS_KEY = 'assetx.access.v1';
const REFRESH_KEY = 'assetx.refresh.v1';

let memory: { access: string | null; refresh: string | null } = {
  access: null,
  refresh: null,
};

/** Web storage is optional (SSR, private mode, blocked third-party storage). */
function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function read(key: string): string | null {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function purgeLegacyStorage(): void {
  try {
    const store = storage();
    store?.removeItem(ACCESS_KEY);
    store?.removeItem(REFRESH_KEY);
  } catch { /* storage unavailable */ }
}

export const tokenStore = {
  set(access: string, refresh?: string | null): void {
    memory.access = access;
    memory.refresh = refresh ?? null;
    if (isCookieMode()) {
      purgeLegacyStorage();
      return;
    }
    try {
      const store = storage();
      store?.setItem(ACCESS_KEY, access);
      if (refresh) store?.setItem(REFRESH_KEY, refresh);
      else store?.removeItem(REFRESH_KEY);
    } catch { /* storage unavailable */ }
  },
  getAccess(): string | null {
    if (isCookieMode()) return memory.access;
    return memory.access ?? read(ACCESS_KEY);
  },
  /** In cookie mode the refresh token is intentionally unreadable from JavaScript. */
  getRefresh(): string | null {
    if (isCookieMode()) return null;
    return memory.refresh ?? read(REFRESH_KEY);
  },
  clear(): void {
    memory.access = null;
    memory.refresh = null;
    purgeLegacyStorage();
  },
};
