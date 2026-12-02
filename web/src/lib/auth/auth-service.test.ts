import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { API_BASE_URL } from '../api/client';
import { refreshSession, restoreSessionFromStored } from './auth-service';
import { tokenStore } from './token-store';

function accessToken(revision: number): string {
  const payload = {
    sub: 'synthetic-user',
    username: 'test-user',
    tenant_id: 'synthetic-tenant',
    roles: ['TestRole'],
    permissions: ['assets.read'],
    exp: revision === 0 ? 0 : Math.floor(Date.now() / 1000) + 3600,
    revision,
  };
  return `synthetic.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('refreshSession', () => {
  const fetchMock = vi.fn();
  let storage: Map<string, string>;

  beforeEach(() => {
    storage = new Map();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => { storage.set(key, value); },
      removeItem: (key: string) => { storage.delete(key); },
    });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
    tokenStore.clear();
  });

  afterEach(() => {
    tokenStore.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('persists each rotated pair and refreshes R0 -> R1 -> R2 without replaying R0', async () => {
    const a1 = accessToken(1);
    const a2 = accessToken(2);
    tokenStore.set(accessToken(0), 'synthetic-refresh-0');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ accessToken: a1, refreshToken: 'synthetic-refresh-1' }))
      .mockResolvedValueOnce(jsonResponse({ accessToken: a2, refreshToken: 'synthetic-refresh-2' }));

    const first = await refreshSession();
    expect(first).toMatchObject({
      accessToken: a1,
      refreshToken: 'synthetic-refresh-1',
      user: { id: 'synthetic-user', username: 'test-user', roles: ['TestRole'] },
      tenant: { id: 'synthetic-tenant' },
      permissions: ['assets.read'],
    });
    expect(tokenStore.getAccess()).toBe(a1);
    expect(tokenStore.getRefresh()).toBe('synthetic-refresh-1');
    expect(storage.get('assetx.access.v1')).toBe(a1);
    expect(storage.get('assetx.refresh.v1')).toBe('synthetic-refresh-1');

    const second = await refreshSession();
    expect(second?.accessToken).toBe(a2);
    expect(second?.refreshToken).toBe('synthetic-refresh-2');
    expect(tokenStore.getAccess()).toBe(a2);
    expect(tokenStore.getRefresh()).toBe('synthetic-refresh-2');
    expect(storage.get('assetx.access.v1')).toBe(a2);
    expect(storage.get('assetx.refresh.v1')).toBe('synthetic-refresh-2');
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(1, `${API_BASE_URL}/auth/refresh`, expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ refreshToken: 'synthetic-refresh-0' }),
    }));
    expect(fetchMock).toHaveBeenNthCalledWith(2, `${API_BASE_URL}/auth/refresh`, expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ refreshToken: 'synthetic-refresh-1' }),
    }));
  });

  it('shares one in-flight promise with concurrent refresh and restore callers', async () => {
    let resolveResponse!: (response: Response) => void;
    const response = new Promise<Response>((resolve) => { resolveResponse = resolve; });
    tokenStore.set(accessToken(0), 'synthetic-refresh-0');
    fetchMock.mockReturnValueOnce(response);

    const first = refreshSession();
    const second = refreshSession();
    const restored = restoreSessionFromStored();
    resolveResponse(jsonResponse({ accessToken: accessToken(1), refreshToken: 'synthetic-refresh-1' }));
    const sessions = await Promise.all([first, second, restored]);

    expect(first).toBe(second);
    expect(sessions[0]).not.toBeNull();
    expect(sessions[1]).toBe(sessions[0]);
    expect(sessions[2]).toBe(sessions[0]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('clears both tokens after one rejected refresh, then allows a new session to refresh', async () => {
    tokenStore.set(accessToken(0), 'synthetic-refresh-0');
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: { code: 'REFRESH_REJECTED', message: 'Synthetic refresh rejected' } }, 401))
      .mockRejectedValue(new Error('Unexpected additional refresh request'));

    expect(await Promise.all([refreshSession(), refreshSession()])).toEqual([null, null]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(tokenStore.getAccess()).toBeNull();
    expect(tokenStore.getRefresh()).toBeNull();
    expect(storage.size).toBe(0);

    tokenStore.set(accessToken(0), 'synthetic-new-login-refresh');
    fetchMock.mockResolvedValueOnce(jsonResponse({ accessToken: accessToken(1), refreshToken: 'synthetic-new-rotated-refresh' }));
    expect(await refreshSession()).not.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(tokenStore.getRefresh()).toBe('synthetic-new-rotated-refresh');
  });

  it('clears both tokens on a network rejection without retrying', async () => {
    tokenStore.set(accessToken(0), 'synthetic-refresh-0');
    fetchMock.mockRejectedValue(new TypeError('Synthetic network failure'));

    expect(await refreshSession()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(tokenStore.getAccess()).toBeNull();
    expect(tokenStore.getRefresh()).toBeNull();
    expect(storage.size).toBe(0);
  });

  it('does not send a request when no refresh token is stored', async () => {
    tokenStore.set(accessToken(0), null);

    expect(await refreshSession()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(tokenStore.getAccess()).not.toBeNull();
  });
});
