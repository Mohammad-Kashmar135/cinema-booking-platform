import { Inject, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { RequestContext } from '../../common/context/request-context';
import { AppError } from '../../common/errors/app-error';
import { randomToken, safeEqual, sha256 } from '../../common/utils/crypto';
import { Db, PrismaService } from '../../prisma/prisma.service';
import type { AccessTokenPayload } from './guards';

export interface IssuedTokens {
  accessToken: string;
  accessTokenExpiresIn: number;
  refreshToken: string;
  refreshTokenExpiresAt: Date;
  sessionId: string;
}

/**
 * Access tokens: short-lived HS256 JWTs bound to a session id.
 * Refresh tokens: opaque `<sessionId>.<random>`; only a SHA-256 hash is stored and the
 * secret part rotates on every refresh. Presenting a stale refresh token revokes the session
 * (refresh-token reuse detection).
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private refreshExpiry(): Date {
    return new Date(Date.now() + this.config.jwt.refreshTtlDays * 86_400_000);
  }

  private signAccess(userId: string, sessionId: string): string {
    const payload: AccessTokenPayload = { sub: userId, sid: sessionId, typ: 'access' };
    return this.jwt.sign(payload, {
      secret: this.config.jwt.accessSecret,
      expiresIn: this.config.jwt.accessTtlSeconds,
      algorithm: 'HS256',
    });
  }

  async createSession(userId: string, db: Db = this.prisma): Promise<IssuedTokens> {
    const ctx = RequestContext.get();
    const secret = randomToken(32);
    const expiresAt = this.refreshExpiry();
    const session = await db.session.create({
      data: {
        userId,
        refreshTokenHash: sha256(secret),
        expiresAt,
        ip: ctx?.ip,
        userAgent: ctx?.userAgent,
      },
    });
    return {
      accessToken: this.signAccess(userId, session.id),
      accessTokenExpiresIn: this.config.jwt.accessTtlSeconds,
      refreshToken: `${session.id}.${secret}`,
      refreshTokenExpiresAt: expiresAt,
      sessionId: session.id,
    };
  }

  async rotate(refreshToken: string): Promise<IssuedTokens & { userId: string }> {
    const [sessionId, secret] = refreshToken.split('.');
    if (!sessionId || !secret || !/^[0-9a-f-]{36}$/i.test(sessionId)) {
      throw AppError.unauthorized('REFRESH_INVALID', 'Invalid refresh token');
    }
    const session = await this.prisma.session.findUnique({ where: { id: sessionId }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt < new Date()) {
      throw AppError.unauthorized('REFRESH_INVALID', 'Invalid refresh token');
    }
    if (!safeEqual(session.refreshTokenHash, sha256(secret))) {
      // Reuse of a rotated token: assume theft and kill the session.
      await this.prisma.session.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
      throw AppError.unauthorized('REFRESH_REUSED', 'Refresh token reuse detected; session revoked');
    }
    if (session.user.status !== 'ACTIVE') throw AppError.forbidden('ACCOUNT_DISABLED', 'Account is not active');

    const nextSecret = randomToken(32);
    const expiresAt = this.refreshExpiry();
    const updated = await this.prisma.session.updateMany({
      where: { id: session.id, refreshTokenHash: session.refreshTokenHash, revokedAt: null },
      data: { refreshTokenHash: sha256(nextSecret), expiresAt, lastUsedAt: new Date() },
    });
    if (updated.count !== 1) throw AppError.unauthorized('REFRESH_INVALID', 'Concurrent refresh detected');
    return {
      userId: session.userId,
      sessionId: session.id,
      accessToken: this.signAccess(session.userId, session.id),
      accessTokenExpiresIn: this.config.jwt.accessTtlSeconds,
      refreshToken: `${session.id}.${nextSecret}`,
      refreshTokenExpiresAt: expiresAt,
    };
  }

  async revokeSession(sessionId: string): Promise<void> {
    await this.prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date() } });
  }

  async revokeAll(userId: string, exceptSessionId?: string, db: Db = this.prisma): Promise<number> {
    const res = await db.session.updateMany({
      where: { userId, revokedAt: null, id: exceptSessionId ? { not: exceptSessionId } : undefined },
      data: { revokedAt: new Date() },
    });
    return res.count;
  }
}
