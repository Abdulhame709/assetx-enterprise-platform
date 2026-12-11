import 'reflect-metadata';
import { AuthService } from '../src/application/auth.service';
import { AuditService } from '../src/application/audit.service';
import { DatabasePort, QueryResult } from '../src/core/ports/database.port';
import { PasswordHasher } from '../src/core/ports/auth.port';
import { JwtTokenManager } from '../src/infrastructure/auth/jwt.token-manager';
import { UserRepository } from '../src/infrastructure/repositories/user.repository';
import { AuditRepository } from '../src/infrastructure/repositories/audit.repository';

const TENANT = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';

const user = {
  id: USER,
  username: 'locked_user',
  tenant_id: TENANT,
  is_active: true,
  password_hash: 'irrelevant',
};

function database(lockError: Error): DatabasePort {
  return {
    async query<T>(): Promise<QueryResult<T>> {
      return { rows: [user] as unknown as T[], rowCount: 1 };
    },
    async queryAsTenant<T>(): Promise<QueryResult<T>> {
      return { rows: [] as T[], rowCount: 0 };
    },
    async exec(): Promise<void> {},
    async setTenant(): Promise<void> {},
    async withAdvisoryLock<T>(): Promise<T> {
      throw lockError;
    },
    async close(): Promise<void> {},
  };
}

const hasher: PasswordHasher = {
  async hash() {
    return 'hash';
  },
  async verify() {
    return false;
  },
};

function service(lockError: Error): AuthService {
  const db = database(lockError);
  return new AuthService(
    db,
    new UserRepository(db),
    hasher,
    new JwtTokenManager('a'.repeat(40), 'b'.repeat(40)),
    new AuditService(new AuditRepository(db), db),
  );
}

describe('AuthService login advisory lock', () => {
  it('fails closed as ACCOUNT_LOCKED when the lock wait times out (SQLSTATE 55P03)', async () => {
    const error = Object.assign(new Error('canceling statement due to lock timeout'), { code: '55P03' });
    await expect(service(error).login({ username: 'locked_user', password: 'x' })).rejects.toThrow(
      'ACCOUNT_LOCKED',
    );
  });

  it('does not mask unrelated database errors', async () => {
    const error = Object.assign(new Error('connection terminated'), { code: '57P01' });
    await expect(service(error).login({ username: 'locked_user', password: 'x' })).rejects.toThrow(
      'connection terminated',
    );
  });
});
