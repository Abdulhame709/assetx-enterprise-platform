/**
 * Typed API client layer for the AssetX frontend (Phase PRE-P3.1).
 * - base URL from NEXT_PUBLIC_API_URL (falls back to /api proxy).
 * - auto-injects the Bearer token from the token store.
 * - on 401 with a refresh token available, attempts a one-time refresh and retries.
 * - throws ApiError with status + message for structured handling.
 * - ADR-017: in cookie mode every request may carry the HttpOnly session cookie
 *   and mutating requests echo the readable CSRF cookie.
 */
import { isCookieMode, readCsrfToken } from '../auth/cookie-mode';

/**
 * Browser calls stay same-origin by default so that the Next.js proxy can
 * reach the backend from the server. A public localhost value would otherwise
 * point to the end user's own device, which breaks login and session refresh
 * from phones or external previews.
 */
export function resolveApiBaseUrl(configuredUrl = process.env.NEXT_PUBLIC_API_URL): string {
  const value = configuredUrl?.trim();
  if (!value || /^https?:\/\/(localhost|127\.0\.0\.1)(?::\d+)?(?:\/|$)/i.test(value)) {
    return '/api';
  }
  return value.replace(/\/$/, '');
}

export const API_BASE_URL = resolveApiBaseUrl();

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details: Record<string, unknown>;
  constructor(status: number, message: string, code?: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** explicit token override; auto-attached from store when omitted */
  token?: string | null;
  headers?: Record<string, string>;
  /** set true to skip the automatic 401-refresh-retry */
  skipAuthRefresh?: boolean;
  /** per-request timeout in milliseconds (default 30s) */
  timeoutMs?: number;
}

/** Guarantee a request cannot hang forever on slow or broken networks. */
const DEFAULT_TIMEOUT_MS = 30000;

function timeoutSignal(ms: number): AbortSignal | undefined {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  return undefined;
}

async function readBody<T>(res: Response): Promise<T> {
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  if (!text) return undefined as T;
  try { return JSON.parse(text) as T; } catch { return text as unknown as T; }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestOptions = {},
): Promise<T> {
  const { method = 'GET', body, token, headers, skipAuthRefresh, timeoutMs = DEFAULT_TIMEOUT_MS } = options;
  const { tokenStore } = await import('../auth/token-store');
  const authToken = token !== undefined ? token : tokenStore.getAccess();

  const doRequest = async (t: string | null): Promise<Response> => {
    const signal = timeoutSignal(timeoutMs);
    const cookieMode = isCookieMode();
    // The CSRF token is re-read per attempt: a previous 401 may have rotated it.
    const csrfToken = cookieMode && method !== 'GET' ? readCsrfToken() : null;
    try {
      return await fetch(`${API_BASE_URL}${path}`, {
        method,
        ...(cookieMode ? { credentials: 'include' as const } : {}),
        headers: {
          'Content-Type': 'application/json',
          ...(t ? { Authorization: `Bearer ${t}` } : {}),
          ...(csrfToken ? { 'X-CSRF-Token': csrfToken } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      // Normalize aborts/timeouts so callers see the same error shape as HTTP failures.
      if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new ApiError(408, 'Request timed out', 'REQUEST_TIMEOUT');
      }
      throw error;
    }
  };

  let res = await doRequest(authToken);

  const isRefreshRequest = path.split(/[?#]/, 1)[0].replace(/\/+$/, '') === '/auth/refresh';
  // Retry at most once; refresh requests and explicit tokens must never auto-refresh.
  if (res.status === 401 && !skipAuthRefresh && token === undefined && !isRefreshRequest) {
    const { refreshSession } = await import('../auth/auth-service');
    // Check after the import: another request may have completed a rotation meanwhile.
    const currentToken = tokenStore.getAccess();
    if (currentToken && currentToken !== authToken) {
      res = await doRequest(currentToken);
    } else {
      const newSession = await refreshSession();
      if (newSession) {
        res = await doRequest(newSession.accessToken);
      }
    }
  }

  if (!res.ok) {
    let message = res.statusText;
    let code: string | undefined;
    let details: Record<string, unknown> = {};
    try {
      const data = (await res.json()) as {
        message?: string;
        error?: string | { code?: string; message?: string; details?: Record<string, unknown> };
        code?: string;
      };
      // Backend error envelope: { data:null, error:{ code, message } }
      const errPayload = data?.error;
      if (typeof errPayload === 'object' && errPayload !== null) {
        code = errPayload.code;
        message = errPayload.message ?? res.statusText;
        details = errPayload.details ?? {};
      } else {
        message = data.message ?? errPayload ?? res.statusText;
        code = data.code;
      }
    } catch {
      /* non-json error body */
    }
    throw new ApiError(res.status, message, code, details);
  }

  return readBody<T>(res);
}

export const http = {
  get: <T = unknown>(path: string, token?: string | null) => apiFetch<T>(path, { method: 'GET', token }),
  post: <T = unknown>(path: string, body?: unknown, token?: string | null) =>
    apiFetch<T>(path, { method: 'POST', body, token }),
  put: <T = unknown>(path: string, body?: unknown, token?: string | null) =>
    apiFetch<T>(path, { method: 'PUT', body, token }),
  patch: <T = unknown>(path: string, body?: unknown, token?: string | null) =>
    apiFetch<T>(path, { method: 'PATCH', body, token }),
  del: <T = unknown>(path: string, token?: string | null) => apiFetch<T>(path, { method: 'DELETE', token }),
};
