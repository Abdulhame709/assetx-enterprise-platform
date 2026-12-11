/**
 * AuthService — authentication use cases.
 * Registration, login, logout, refresh rotation, reset-password, session handling.
 * Reference: Security Architecture (DOC-13) · FRS FR-AUT-* · BR-SEC-005
 */
import { Inject, Injectable } from '@nestjs/common';
import { DatabasePort } from '../core/ports/database.port';
import { PasswordHasher, TokenManager, TokenPayload } from '../core/ports/auth.port';
import { UserRepository } from '../infrastructure/repositories/user.repository';
import { DATABASE_PORT, PASSWORD_HASHER, TOKEN_MANAGER } from '../core/ports/tokens';
import { getPermissionVersion } from '../bootstrap/permission-version';
import { AuditService } from './audit.service';
import { validatePassword } from './password-policy';
import { AUDIT_EVENTS } from '../core/constants/audit-events';
import { createHash, randomBytes, randomUUID } from 'crypto';

const PASSWORD_RESET_TTL_MS = 15 * 60 * 1000;
const REFRESH_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const LOGIN_MAX_FAILED_ATTEMPTS = 5;
const LOGIN_LOCKOUT_MINUTES = 15;

function hashOpaqueToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex');
}

export interface RegisterInput {
  tenantId: string;
  username: string;
  email?: string;
  password: string;
  full_name?: string;
  department?: string;
  phone?: string;
}

export interface LoginInput {
  username: string;
  password: string;
}

@Injectable()
export class AuthService {
  constructor(
    @Inject(DATABASE_PORT) private readonly db: DatabasePort,
    private readonly users: UserRepository,
    @Inject(PASSWORD_HASHER) private readonly hasher: PasswordHasher,
    @Inject(TOKEN_MANAGER) private readonly tokens: TokenManager,
    private readonly audit: AuditService,
  ) {}

  /**
   * True when the user failed LOGIN_MAX_FAILED_ATTEMPTS logins within the
   * lockout window and has not logged in successfully since. Derived from the
   * audit trail so it holds across restarts and multiple server instances.
   */
  private async isLockedOut(userId: string, tenantId: string): Promise<boolean> {
    await this.db.setTenant(tenantId);
    const { rows } = await this.db.query<{ failed: string }>(
      `SELECT count(*)::text AS failed
         FROM audit_events
        WHERE user_id = $1
          AND action_type = 'AUTH_LOGIN_FAILED'
          AND created_at > now() - ($2::int * interval '1 minute')
          AND created_at > COALESCE(
                (SELECT max(created_at) FROM audit_events
                  WHERE user_id = $1 AND action_type IN ('AUTH_LOGIN_SUCCESS', 'AUTH_PASSWORD_RESET', 'AUTH_PASSWORD_CHANGED')),
                '-infinity'::timestamptz)`,
      [userId, LOGIN_LOCKOUT_MINUTES],
    );
    return Number(rows[0]?.failed ?? 0) >= LOGIN_MAX_FAILED_ATTEMPTS;
  }

  async register(input: RegisterInput): Promise<{ user: { id: string; username: string }; message: string }> {
    validatePassword(input.password, input.username);
    if (!input.tenantId) throw new Error('TENANT_REQUIRED');
    await this.db.setTenant(input.tenantId);
    const existing = await this.users.findByUsername(input.username);
    if (existing) throw new Error('USERNAME_EXISTS');

    const hash = await this.hasher.hash(input.password);
    const user = await this.users.create({
      tenant_id: input.tenantId,
      username: input.username,
      email: input.email,
      password_hash: hash,
      full_name: input.full_name,
      department: input.department,
      phone: input.phone,
    });
    return {
      user: { id: user.id, username: user.username },
      message: 'registered_pending_email_verification',
    };
  }

  async login(input: LoginInput): Promise<{
    accessToken: string;
    refreshToken: string;
    user: { id: string; username: string; tenant_id: string };
  }> {
    const user = await this.users.findByUsername(input.username);
    if (!user || !user.is_active) {
      // Spend the same hashing time as a real check so response time does not
      // reveal whether the username exists.
      await this.hasher.verify(input.password, await this.dummyHash());
      throw new Error('INVALID_CREDENTIALS');
    }
    // Attempts for one user are checked and recorded one at a time. The lock is
    // a PostgreSQL advisory lock, so it also serializes attempts across every
    // application instance sharing the database (an in-process queue would let
    // two instances both pass the lockout check before either failure is saved).
    try {
      return await this.db.withAdvisoryLock(this.loginLockKey(user.id), () =>
        this.loginKnownUser(input, user),
      );
    } catch (error) {
      // SQLSTATE 55P03 (lock_not_available) means the advisory-lock wait hit
      // `lock_timeout`, e.g. a burst of attempts against one account on a slow
      // host. Fail closed with the same response as a locked account instead of
      // surfacing a 500 with the raw database message.
      if ((error as { code?: string }).code === '55P03') throw new Error('ACCOUNT_LOCKED');
      throw error;
    }
  }

  /** Stable 32-bit advisory-lock key for one user's login critical section. */
  private loginLockKey(userId: string): number {
    return createHash('sha256').update(`login:${userId}`, 'utf8').digest().readInt32BE(0);
  }

  private dummyHashPromise?: Promise<string>;
  private dummyHash(): Promise<string> {
    this.dummyHashPromise ??= this.hasher.hash(randomUUID());
    return this.dummyHashPromise;
  }

  private async loginKnownUser(
    input: LoginInput,
    user: NonNullable<Awaited<ReturnType<UserRepository['findByUsername']>>>,
  ): Promise<{
    accessToken: string;
    refreshToken: string;
    user: { id: string; username: string; tenant_id: string };
  }> {
    if (await this.isLockedOut(user.id, user.tenant_id)) throw new Error('ACCOUNT_LOCKED');
    const valid = await this.hasher.verify(input.password, user.password_hash);
    if (!valid) {
      // Not swallowed: if the failure cannot be recorded the lockout would silently stop working.
      await this.audit.log({
        tenant_id: user.tenant_id,
        userId: user.id,
        action: AUDIT_EVENTS.AUTH_LOGIN_FAILED,
        entity: 'auth',
        entityId: user.id,
        metadata: { username: input.username, reason: 'invalid_password' },
      });
      throw new Error('INVALID_CREDENTIALS');
    }

    await this.db.setTenant(user.tenant_id);
    const roleNames = await this.users.findRoleNames(user.id);
    const role = roleNames[0] ?? 'Employee';
    const permissions = await this.users.findPermissionKeys(user.id);
    const permissionVersion = await getPermissionVersion(this.db, user.tenant_id);
    const sessionId = randomUUID();

    const payload: TokenPayload = {
      sub: user.id,
      username: user.username,
      tenant_id: user.tenant_id,
      role,
      roles: roleNames.length ? roleNames : ['Employee'],
      permissions,
      permission_version: permissionVersion,
      session_id: sessionId,
    };
    const accessToken = this.tokens.signAccessToken(payload);
    const refreshToken = this.tokens.signRefreshToken(payload);
    await this.db.query(
      `INSERT INTO auth_sessions (id, user_id, tenant_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        sessionId,
        user.id,
        user.tenant_id,
        hashOpaqueToken(refreshToken),
        new Date(Date.now() + REFRESH_SESSION_TTL_MS).toISOString(),
      ],
    );

    await this.users.updateLastLogin(user.id);
    await this.audit.log({
      tenant_id: user.tenant_id,
      userId: user.id,
      action: AUDIT_EVENTS.AUTH_LOGIN_SUCCESS,
      entity: 'auth',
      entityId: user.id,
      metadata: { username: user.username },
    }).catch(() => undefined);
    return {
      accessToken,
      refreshToken,
      user: { id: user.id, username: user.username, tenant_id: user.tenant_id },
    };
  }

  /**
   * Local maintenance-only verification used after a password reset. This
   * deliberately does not create a session, return tokens, or expose hashes.
   */
  async verifyPasswordForLocalReset(username: string, password: string): Promise<boolean> {
    const user = await this.users.findByUsername(username);
    if (!user || !user.is_active) return false;
    return this.hasher.verify(password, user.password_hash);
  }

  /** Logout: revoke the server-side sessions behind the access and refresh tokens. */
  async logout(token: string, refreshToken?: string): Promise<void> {
    const sessionIds = new Set<string>();
    const payload = this.tokens.decode(token);
    if (payload?.session_id) sessionIds.add(payload.session_id);
    if (refreshToken) {
      // An expired or already-rotated cookie is still a successful logout; only a
      // valid refresh token names a session that has to be revoked here.
      try {
        const refresh = this.tokens.verifyRefreshToken(refreshToken);
        if (refresh?.session_id) sessionIds.add(refresh.session_id);
      } catch {
        /* invalid or expired refresh cookie: nothing left to revoke */
      }
    }
    if (!sessionIds.size) return;
    await this.db.query(
      `UPDATE auth_sessions SET revoked_at = now()
       WHERE id = ANY($1::uuid[]) AND revoked_at IS NULL`,
      [[...sessionIds]],
    );
  }

  /**
   * Refresh with one-time rotation. The old refresh token is atomically revoked
   * and linked to the replacement, so replaying it fails across all instances.
   */
  async refresh(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
    // An expired or invalid token is a normal end-of-session, not a server
    // fault: the client must receive 401 so it can clear the stale session.
    let payload: TokenPayload;
    try {
      payload = this.tokens.verifyRefreshToken(refreshToken);
    } catch {
      throw new Error('UNAUTHORIZED');
    }
    await this.db.setTenant(payload.tenant_id);
    const user = await this.users.findById(payload.sub);
    if (!user || !user.is_active) throw new Error('SESSION_REVOKED');

    const roleNames = await this.users.findRoleNames(user.id);
    const permissions = await this.users.findPermissionKeys(user.id);
    const currentVersion = await getPermissionVersion(this.db, user.tenant_id);
    const newSessionId = randomUUID();
    const clean: TokenPayload = {
      sub: user.id,
      username: user.username,
      tenant_id: user.tenant_id,
      role: roleNames[0] ?? 'Employee',
      roles: roleNames.length ? roleNames : ['Employee'],
      permissions,
      permission_version: currentVersion,
      session_id: newSessionId,
    };
    const newAccessToken = this.tokens.signAccessToken(clean);
    const newRefreshToken = this.tokens.signRefreshToken(clean);
    const { rows } = await this.db.query<{ id: string }>(
      `WITH consumed AS (
         UPDATE auth_sessions
         SET revoked_at = now(), replaced_by = $6
         WHERE id = $1 AND user_id = $2 AND tenant_id = $3
           AND token_hash = $4 AND revoked_at IS NULL AND expires_at > now()
         RETURNING id
       ), inserted AS (
         INSERT INTO auth_sessions (id, user_id, tenant_id, token_hash, expires_at)
         SELECT $6, $2, $3, $5, $7 FROM consumed
         RETURNING id
       )
       SELECT id FROM inserted`,
      [
        payload.session_id,
        user.id,
        user.tenant_id,
        hashOpaqueToken(refreshToken),
        hashOpaqueToken(newRefreshToken),
        newSessionId,
        new Date(Date.now() + REFRESH_SESSION_TTL_MS).toISOString(),
      ],
    );
    if (!rows[0]) {
      await this.containReplayedRefreshToken(payload, refreshToken);
      throw new Error('SESSION_REVOKED');
    }

    await this.audit.log({
      tenant_id: user.tenant_id,
      userId: user.id,
      action: AUDIT_EVENTS.AUTH_TOKEN_REFRESH,
      entity: 'auth',
      entityId: user.id,
    }).catch(() => undefined);
    return { accessToken: newAccessToken, refreshToken: newRefreshToken };
  }

  /**
   * Reusing a refresh token that was already rotated is the signature of a stolen
   * cookie: revoke the whole replacement chain so the thief's descendant cannot
   * outlive the legitimate rotation. A short grace window keeps a legitimate
   * multi-tab race from logging everyone out — the losing tab retries with the
   * cookie the winning tab just set (ADR-017).
   */
  private async containReplayedRefreshToken(
    payload: TokenPayload,
    refreshToken: string,
  ): Promise<void> {
    const { rows } = await this.db.query<{ revoked_at: Date | string | null }>(
      `SELECT revoked_at FROM auth_sessions
        WHERE id = $1 AND user_id = $2 AND tenant_id = $3 AND token_hash = $4`,
      [payload.session_id, payload.sub, payload.tenant_id, hashOpaqueToken(refreshToken)],
    );
    const revokedAt = rows[0]?.revoked_at;
    if (!revokedAt) return; // unknown or expired token, nothing to contain

    const graceMs = Number(process.env.AUTH_REFRESH_REUSE_GRACE_SECONDS ?? '30') * 1000;
    const revokedAgoMs = Date.now() - new Date(revokedAt).getTime();
    if (Number.isFinite(graceMs) && graceMs > 0 && revokedAgoMs < graceMs) return;

    await this.db.query(
      `WITH RECURSIVE chain AS (
         SELECT id, replaced_by FROM auth_sessions WHERE id = $1
         UNION ALL
         SELECT child.id, child.replaced_by
           FROM auth_sessions child
           JOIN chain ON child.id = chain.replaced_by
       )
       UPDATE auth_sessions SET revoked_at = now()
        WHERE id IN (SELECT id FROM chain) AND revoked_at IS NULL`,
      [payload.session_id],
    );
  }

  /**
   * Change the signed-in user's own password after checking the current one.
   * The caller keeps the session it used; every other session for the user is
   * revoked so a stolen refresh token cannot outlive the password change.
   */
  async changeOwnPassword(
    userId: string,
    tenantId: string,
    currentPassword: string,
    newPassword: string,
    currentSessionId?: string,
  ): Promise<void> {
    const user = await this.users.findByIdInTenant(userId, tenantId);
    if (!user || !user.is_active) throw new Error('USER_NOT_FOUND');
    const valid = await this.hasher.verify(currentPassword, user.password_hash);
    if (!valid) throw new Error('INVALID_CURRENT_PASSWORD');
    validatePassword(newPassword, user.username);
    if (await this.hasher.verify(newPassword, user.password_hash)) throw new Error('PASSWORD_UNCHANGED');

    const passwordHash = await this.hasher.hash(newPassword);
    await this.db.queryAsTenant(tenantId,
      `UPDATE users SET password_hash = $3, updated_at = now()
       WHERE id = $1 AND tenant_id = $2`,
      [user.id, tenantId, passwordHash],
    );
    if (currentSessionId) {
      await this.db.queryAsTenant(tenantId,
        `UPDATE auth_sessions SET revoked_at = now()
         WHERE user_id = $1 AND tenant_id = $2 AND revoked_at IS NULL AND id <> $3`,
        [user.id, tenantId, currentSessionId],
      );
    } else {
      await this.db.queryAsTenant(tenantId,
        `UPDATE auth_sessions SET revoked_at = now()
         WHERE user_id = $1 AND tenant_id = $2 AND revoked_at IS NULL`,
        [user.id, tenantId],
      );
    }
    await this.audit.log({
      tenant_id: tenantId,
      userId: user.id,
      action: AUDIT_EVENTS.AUTH_PASSWORD_CHANGED,
      entity: 'auth',
      entityId: user.id,
      metadata: { username: user.username, self_service: true },
    }).catch(() => undefined);
  }

  /** Administrator password reset; every session of the target user is revoked. */
  async setPasswordByAdmin(userId: string, tenantId: string, newPassword: string): Promise<void> {
    const user = await this.users.findByIdInTenant(userId, tenantId);
    if (!user) throw new Error('USER_NOT_FOUND');
    validatePassword(newPassword, user.username);

    const passwordHash = await this.hasher.hash(newPassword);
    await this.db.queryAsTenant(tenantId,
      `UPDATE users SET password_hash = $3, updated_at = now()
       WHERE id = $1 AND tenant_id = $2`,
      [user.id, tenantId, passwordHash],
    );
    await this.db.queryAsTenant(tenantId,
      `UPDATE auth_sessions SET revoked_at = now()
       WHERE user_id = $1 AND tenant_id = $2 AND revoked_at IS NULL`,
      [user.id, tenantId],
    );
    await this.audit.log({
      tenant_id: tenantId,
      userId: user.id,
      action: AUDIT_EVENTS.AUTH_PASSWORD_RESET,
      entity: 'auth',
      entityId: user.id,
      metadata: { username: user.username, by: 'admin' },
    }).catch(() => undefined);
  }

  /**
   * Request a password reset. The raw token is returned only for the local/test
   * adapter; production delivery must send it through a trusted email provider.
   */
  async requestPasswordReset(username: string): Promise<{ message: string; resetToken?: string }> {
    const user = await this.users.findByUsername(username);
    if (!user) return { message: 'if_user_exists_reset_sent' };

    const resetToken = randomBytes(32).toString('base64url');
    const tokenHash = hashOpaqueToken(resetToken);
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MS).toISOString();
    await this.db.query(
      `UPDATE password_reset_tokens SET used_at = now()
       WHERE user_id = $1 AND used_at IS NULL`,
      [user.id],
    );
    await this.db.query(
      `INSERT INTO password_reset_tokens (user_id, tenant_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [user.id, user.tenant_id, tokenHash, expiresAt],
    );

    return { message: 'if_user_exists_reset_sent', resetToken };
  }

  /** Complete a reset with a valid, unexpired, one-time token. */
  async completePasswordReset(resetToken: string, newPassword: string): Promise<void> {
    validatePassword(newPassword);
    if (!resetToken || resetToken.length < 40) {
      throw new Error('PASSWORD_RESET_TOKEN_INVALID');
    }

    const { rows } = await this.db.query<{
      id: string;
      user_id: string;
      tenant_id: string;
    }>(
      `UPDATE password_reset_tokens
       SET used_at = now()
       WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
       RETURNING id, user_id, tenant_id`,
      [hashOpaqueToken(resetToken)],
    );
    const token = rows[0];
    if (!token) throw new Error('PASSWORD_RESET_TOKEN_INVALID');

    await this.db.setTenant(token.tenant_id);
    const user = await this.users.findById(token.user_id);
    if (!user || !user.is_active) throw new Error('PASSWORD_RESET_TOKEN_INVALID');
    validatePassword(newPassword, user.username);

    const passwordHash = await this.hasher.hash(newPassword);
    await this.db.query(
      `UPDATE users SET password_hash = $2, updated_at = now()
       WHERE id = $1 AND tenant_id = $3`,
      [user.id, passwordHash, token.tenant_id],
    );
    await this.db.query(
      `UPDATE auth_sessions SET revoked_at = now()
       WHERE user_id = $1 AND revoked_at IS NULL`,
      [user.id],
    );

    await this.audit.log({
      tenant_id: token.tenant_id,
      userId: user.id,
      action: AUDIT_EVENTS.AUTH_PASSWORD_RESET,
      entity: 'auth',
      entityId: user.id,
    }).catch(() => undefined);
  }
}
