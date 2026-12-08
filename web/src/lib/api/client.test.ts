import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE_URL, ApiError, apiFetch, resolveApiBaseUrl } from './client';
import * as authService from '../auth/auth-service';
import { tokenStore } from '../auth/token-store';

describe('resolveApiBaseUrl', () => {
  it('uses the same-origin proxy when no public API URL is configured', () => {
    expect(resolveApiBaseUrl(undefined)).toBe('/api');
  });

  it('does not expose localhost as an API destination to external browsers', () => {
    expect(resolveApiBaseUrl('http://localhost:3001')).toBe('/api');
    expect(resolveApiBaseUrl('https://127.0.0.1:3001/')).toBe('/api');
  });

  it('keeps an explicit non-local API URL and normalizes its trailing slash', () => {
    expect(resolveApiBaseUrl('https://api.example.test/')).toBe('https://api.example.test');
  });
});

const ACCESS_0 = 'synthetic-access-0';
const ACCESS_1 = 'synthetic-access-1';
const REFRESH_0 = 'synthetic-refresh-0';
const REFRESH_1 = 'synthetic-refresh-1';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function unauthorized(): Response {
  return jsonResponse({ error: {
    code: 'ACCESS_EXPIRED',
    message: 'Synthetic access expired',
    details: { source: 'protected-request' },
  } }, 401);
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

describe('apiFetch authentication refresh', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: vi.fn(),
      removeItem: vi.fn(),
    });
    tokenStore.clear();
    tokenStore.set(ACCESS_0, REFRESH_0);
  });

  afterEach(() => {
    tokenStore.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('deduplicates concurrent 401s and retries both requests with the rotated access token', async () => {
    const refreshResponse = deferred<Response>();
    const refreshSpy = vi.spyOn(authService, 'refreshSession');
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === `${API_BASE_URL}/auth/refresh`) return refreshResponse.promise;
      const authorization = new Headers(init?.headers).get('Authorization');
      return Promise.resolve(authorization === `Bearer ${ACCESS_0}`
        ? unauthorized()
        : jsonResponse({ ok: authorization === `Bearer ${ACCESS_1}` }));
    });

    const requests = Promise.all([apiFetch('/assets'), apiFetch('/locations')]);
    try {
      await vi.waitFor(() => { expect(refreshSpy).toHaveBeenCalledTimes(2); });
    } finally {
      refreshResponse.resolve(jsonResponse({ accessToken: ACCESS_1, refreshToken: REFRESH_1 }));
    }

    expect(await requests).toEqual([{ ok: true }, { ok: true }]);
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls.filter(([url]) => url === `${API_BASE_URL}/auth/refresh`)).toHaveLength(1);
    expect(tokenStore.getAccess()).toBe(ACCESS_1);
    expect(tokenStore.getRefresh()).toBe(REFRESH_1);
  });

  it('preserves the original ApiError and clears tokens when the single refresh is rejected', async () => {
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'REFRESH_REJECTED', message: 'Synthetic refresh rejected' } }, 401))
      .mockRejectedValue(new Error('Unexpected additional request'));

    const error = await apiFetch('/assets').catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 401,
      message: 'Synthetic access expired',
      code: 'ACCESS_EXPIRED',
      details: { source: 'protected-request' },
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(tokenStore.getAccess()).toBeNull();
    expect(tokenStore.getRefresh()).toBeNull();
  });

  it('retries the original request only once and preserves its body, headers and final ApiError', async () => {
    fetchMock
      .mockResolvedValueOnce(unauthorized())
      .mockResolvedValueOnce(jsonResponse({ accessToken: ACCESS_1, refreshToken: REFRESH_1 }))
      .mockResolvedValueOnce(jsonResponse({ error: {
        code: 'STILL_UNAUTHORIZED', message: 'Synthetic retry denied', details: { retry: true },
      } }, 401))
      .mockRejectedValue(new Error('Unexpected additional request'));
    const body = { name: 'Synthetic asset' };

    const error = await apiFetch('/assets/synthetic', {
      method: 'PATCH', body, headers: { 'X-Synthetic-Test': 'bounded-retry' },
    }).catch((failure: unknown) => failure);

    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 401, code: 'STILL_UNAUTHORIZED', message: 'Synthetic retry denied', details: { retry: true },
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [callIndex, access] of [[0, ACCESS_0], [2, ACCESS_1]] as const) {
      const [url, init] = fetchMock.mock.calls[callIndex];
      expect(url).toBe(`${API_BASE_URL}/assets/synthetic`);
      // `signal` is injected for per-request timeouts; ignore it here but assert
      // the request shape that matters.
      expect(init).toMatchObject({
        method: 'PATCH',
        body: JSON.stringify(body),
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${access}`,
          'X-Synthetic-Test': 'bounded-retry',
        },
      });
    }
  });

  it('reuses a rotated access token for a delayed stale 401 after the refresh promise has settled', async () => {
    const delayedResponse = deferred<Response>();
    const delayedStarted = deferred<void>();
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url === `${API_BASE_URL}/auth/refresh`) {
        return Promise.resolve(jsonResponse({ accessToken: ACCESS_1, refreshToken: REFRESH_1 }));
      }
      const authorization = new Headers(init?.headers).get('Authorization');
      if (authorization === `Bearer ${ACCESS_0}` && url === `${API_BASE_URL}/slow`) {
        delayedStarted.resolve();
        return delayedResponse.promise;
      }
      return Promise.resolve(authorization === `Bearer ${ACCESS_0}`
        ? unauthorized()
        : jsonResponse({ ok: authorization === `Bearer ${ACCESS_1}` }));
    });

    const slowRequest = apiFetch('/slow');
    await delayedStarted.promise;
    expect(await apiFetch('/fast')).toEqual({ ok: true });
    delayedResponse.resolve(unauthorized());

    expect(await slowRequest).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(fetchMock.mock.calls.filter(([url]) => url === `${API_BASE_URL}/auth/refresh`)).toHaveLength(1);
    expect(tokenStore.getRefresh()).toBe(REFRESH_1);
  });

  it('does not refresh again if the one retry using an already rotated token also returns 401', async () => {
    fetchMock
      .mockImplementationOnce(() => {
        tokenStore.set(ACCESS_1, REFRESH_1);
        return Promise.resolve(unauthorized());
      })
      .mockResolvedValueOnce(unauthorized())
      .mockRejectedValue(new Error('Unexpected additional request'));

    await expect(apiFetch('/assets')).rejects.toMatchObject({ status: 401, code: 'ACCESS_EXPIRED' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe(`Bearer ${ACCESS_1}`);
    expect(fetchMock.mock.calls.some(([url]) => url === `${API_BASE_URL}/auth/refresh`)).toBe(false);
    expect(tokenStore.getRefresh()).toBe(REFRESH_1);
  });

  it.each(['/auth/refresh', '/auth/refresh/', '/auth/refresh?source=regression'])(
    'never automatically refreshes a rejected refresh endpoint request (%s)',
    async (path) => {
      fetchMock.mockResolvedValueOnce(unauthorized()).mockRejectedValue(new Error('Unexpected recursive refresh'));

      await expect(apiFetch(path, { method: 'POST', body: { refreshToken: REFRESH_0 } }))
        .rejects.toMatchObject({ status: 401, code: 'ACCESS_EXPIRED' });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    { label: 'skipAuthRefresh', options: { skipAuthRefresh: true }, expectedToken: ACCESS_0 },
    { label: 'an explicit bearer token', options: { token: 'synthetic-explicit-access' }, expectedToken: 'synthetic-explicit-access' },
    { label: 'an explicit anonymous token', options: { token: null }, expectedToken: null },
  ])('does not auto-refresh with $label', async ({ options, expectedToken }) => {
    fetchMock.mockResolvedValueOnce(unauthorized()).mockRejectedValue(new Error('Unexpected automatic refresh'));

    await expect(apiFetch('/assets', options)).rejects.toBeInstanceOf(ApiError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('Authorization'))
      .toBe(expectedToken ? `Bearer ${expectedToken}` : null);
    expect(tokenStore.getRefresh()).toBe(REFRESH_0);
  });

  it('normalizes an aborted/timeout request into a REQUEST_TIMEOUT ApiError', async () => {
    const timeout = new Error('The operation was aborted due to timeout');
    timeout.name = 'TimeoutError';
    fetchMock.mockRejectedValueOnce(timeout);

    await expect(apiFetch('/assets')).rejects.toMatchObject({
      name: 'ApiError',
      status: 408,
      code: 'REQUEST_TIMEOUT',
    });
    expect(fetchMock.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });
});
