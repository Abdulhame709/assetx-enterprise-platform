/**
 * Unit tests for the production PostgreSQL adapter (F-2).
 *
 * The adapter is only exercised against a mocked `pg` Pool here: these tests
 * pin the transactional contract (tenant context, COMMIT/ROLLBACK, release) and
 * the advisory-lock lifecycle that the login critical section depends on.
 */
const mockQuery = jest.fn();
const mockRelease = jest.fn();
const mockPoolOn = jest.fn();
const mockPoolEnd = jest.fn();

jest.mock('pg', () => ({
  Pool: jest.fn().mockImplementation(() => ({
    connect: jest.fn(async () => ({ query: mockQuery, release: mockRelease })),
    on: mockPoolOn,
    end: mockPoolEnd,
  })),
}));

import { PostgresDatabase } from '../src/infrastructure/database/postgres.database';

const TENANT = '11111111-1111-4111-8111-111111111111';

describe('PostgresDatabase — unit', () => {
  let db: PostgresDatabase;

  beforeEach(() => {
    mockQuery.mockReset();
    mockRelease.mockReset();
    mockQuery.mockResolvedValue({ rows: [{ ok: 1 }], rowCount: 1 });
    db = new PostgresDatabase('postgres://user:pass@localhost:5432/assetx');
  });

  it('runs each query inside a transaction with the tenant context and releases the client', async () => {
    await db.setTenant(TENANT);
    const result = await db.query('SELECT 1 AS ok');

    expect(result).toEqual({ rows: [{ ok: 1 }], rowCount: 1 });
    expect(mockQuery.mock.calls.map(([sql]) => sql)).toEqual([
      'BEGIN',
      "SELECT set_config('app.tenant_id', $1, true)",
      'SELECT 1 AS ok',
      'COMMIT',
    ]);
    expect(mockQuery.mock.calls[1][1]).toEqual([TENANT]);
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('rolls back and still releases the client when a query fails', async () => {
    await db.setTenant(TENANT);
    mockQuery.mockImplementation(async (sql: string) => {
      if (sql === 'SELECT boom') throw new Error('synthetic failure');
      return { rows: [], rowCount: 0 };
    });

    await expect(db.query('SELECT boom')).rejects.toThrow('synthetic failure');
    const sqls = mockQuery.mock.calls.map(([sql]) => sql);
    expect(sqls).toContain('ROLLBACK');
    expect(sqls).not.toContain('COMMIT');
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('rejects an invalid tenant id instead of silently clearing the context', async () => {
    await expect(db.setTenant('not-a-uuid')).rejects.toThrow('INVALID_UUID');
  });

  it('holds and always releases the advisory lock, even when the task throws', async () => {
    await expect(
      db.withAdvisoryLock(42, async () => {
        throw new Error('task failed');
      }),
    ).rejects.toThrow('task failed');

    const sqls = mockQuery.mock.calls.map(([sql]) => sql);
    expect(sqls).toEqual([
      "SET lock_timeout = '10s'",
      'SELECT pg_advisory_lock($1)',
      'SELECT pg_advisory_unlock($1)',
      'RESET lock_timeout',
    ]);
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });

  it('returns the task result while holding the advisory lock', async () => {
    const result = await db.withAdvisoryLock(7, async () => 'done');
    expect(result).toBe('done');
    expect(mockQuery.mock.calls.map(([sql]) => sql)).toContain('SELECT pg_advisory_unlock($1)');
    expect(mockRelease).toHaveBeenCalledTimes(1);
  });
});
