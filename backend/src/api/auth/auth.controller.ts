/**
 * AuthController — Authentication APIs.
 * POST /auth/login · POST /auth/logout · POST /auth/refresh · POST /auth/reset-password
 * There is deliberately no public registration: administrators create users
 * through POST /users/admin/users (permission admin.user).
 * Reference: API Spec (DOC-10) §3.3 · ADR-017 (httpOnly refresh cookie + CSRF)
 */
import { Body, Controller, Header, Headers, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { AuthService } from '../../application/auth.service';
import { LoginRequestDto, RefreshRequestDto, ResetPasswordRequestDto } from '../dto/auth.dto';
import {
  assertCsrfToken,
  assertTrustedOrigin,
  authCookieSettings,
  bodyRefreshAllowed,
  clearAuthCookies,
  generateCsrfToken,
  isNativeClient,
  readCookie,
  setAuthCookies,
} from './auth-cookies';

@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login')
  @Header('Cache-Control', 'no-store')
  async login(
    @Body() dto: LoginRequestDto | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    // A POST with no body leaves `dto` undefined (the validation pipe skips it); answer
    // 401 like any bad credential instead of crashing into a 500.
    if (!dto) throw new Error('INVALID_CREDENTIALS');
    const session = await this.auth.login({ username: dto.username, password: dto.password });

    const settings = authCookieSettings();
    if (settings.mode === 'off' || isNativeClient(req.headers['x-client'])) return session;

    setAuthCookies(res, settings, session.refreshToken, generateCsrfToken());
    // `only` is the enforced mode: the long-lived token never enters JavaScript.
    return settings.mode === 'only'
      ? { accessToken: session.accessToken, user: session.user }
      : session;
  }

  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  @Post('logout')
  @Header('Cache-Control', 'no-store')
  async logout(
    @Headers('authorization') authorization: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const settings = authCookieSettings();
    const accessToken = (authorization ?? '').replace(/^Bearer\s+/i, '').trim();
    const refreshToken =
      settings.mode === 'off' ? null : readCookie(req.headers.cookie, settings.refreshName);

    // SameSite=Lax already keeps the cookie off cross-site POSTs; the origin check
    // is defence in depth. Logout does not require the CSRF token so a stale
    // cookie can always be cleared (the caller holds the access token first).
    if (settings.mode !== 'off' && !isNativeClient(req.headers['x-client'])) {
      assertTrustedOrigin(req.headers);
    }

    await this.auth.logout(accessToken, refreshToken ?? undefined);
    if (settings.mode !== 'off') clearAuthCookies(res, settings);
    return { message: 'logged_out' };
  }

  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('refresh')
  @Header('Cache-Control', 'no-store')
  async refresh(
    @Body() dto: RefreshRequestDto | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    const settings = authCookieSettings();
    const native = isNativeClient(req.headers['x-client']);
    const cookieToken =
      settings.mode === 'off' ? null : readCookie(req.headers.cookie, settings.refreshName);

    // Browser path: the httpOnly cookie is the credential. The refresh token in
    // any request body is ignored so a leaked body token cannot bypass rotation.
    if (!native && cookieToken) {
      assertTrustedOrigin(req.headers);
      const csrfToken = assertCsrfToken(req.headers.cookie, req.headers['x-csrf-token'], settings);
      const rotated = await this.auth.refresh(cookieToken);
      setAuthCookies(res, settings, rotated.refreshToken, csrfToken);
      return { accessToken: rotated.accessToken };
    }

    // Body path: native clients, and legacy/during-rollout browser clients.
    const bodyToken = dto?.refreshToken?.trim();
    const allowed = bodyRefreshAllowed() && (native || settings.mode !== 'only');
    if (bodyToken && allowed) return this.auth.refresh(bodyToken);
    throw new Error('UNAUTHORIZED');
  }

  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('reset-password')
  @Header('Cache-Control', 'no-store')
  async resetPassword(@Body() dto: ResetPasswordRequestDto | undefined) {
    if (!dto) throw new Error('PASSWORD_RESET_TOKEN_INVALID');
    return this.auth.completePasswordReset(dto.resetToken, dto.newPassword);
  }
}
