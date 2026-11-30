import { Injectable } from '@nestjs/common';
import { OtpChannel, OtpPurpose, Prisma, User } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { ROLES } from '../../common/constants/rbac';
import { AppError } from '../../common/errors/app-error';
import { isEmail, normalizeEmail, normalizePhone } from '../../common/utils/normalize';
import { toProfile, userWithAccess } from '../../common/utils/profile';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import type { AuthUser } from '../../common/types/auth-user';
import { ChangePasswordDto, LoginDto, RegisterDto, ResetPasswordDto } from './auth.dto';
import { GoogleAuthService } from './google.service';
import { OtpService } from './otp.service';
import { IssuedTokens, TokenService } from './token.service';

export const BCRYPT_ROUNDS = 12;
// Pre-computed hash used to keep login timing constant for unknown identifiers.
const DUMMY_HASH = bcrypt.hashSync('timing-equaliser-password', 10);

export interface Identifier {
  kind: 'email' | 'phone';
  value: string;
  channel: OtpChannel;
}

export function parseIdentifier(raw: string): Identifier {
  if (isEmail(raw.trim())) return { kind: 'email', value: normalizeEmail(raw)!, channel: 'EMAIL' };
  const phone = normalizePhone(raw);
  if (!phone || !/^\+\d{8,15}$/.test(phone)) throw AppError.badRequest('IDENTIFIER_INVALID', 'Enter a valid email or phone number');
  return { kind: 'phone', value: phone, channel: 'SMS' };
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly otp: OtpService,
    private readonly google: GoogleAuthService,
    private readonly audit: AuditService,
  ) {}

  private async assertActive(user: Pick<User, 'status' | 'statusReason'>) {
    if (user.status === 'BANNED') throw AppError.forbidden('ACCOUNT_BANNED', user.statusReason ?? 'Account banned');
    if (user.status === 'DISABLED') throw AppError.forbidden('ACCOUNT_DISABLED', 'Account disabled');
    if (user.status === 'DELETED') throw AppError.unauthorized('INVALID_CREDENTIALS', 'Invalid credentials');
  }

  private async session(userId: string, tx?: Tx) {
    const tokens = await this.tokens.createSession(userId, tx);
    const user = await (tx ?? this.prisma).user.findUniqueOrThrow({ where: { id: userId }, include: userWithAccess });
    return { tokens, user: toProfile(user) };
  }

  private async findByIdentifier(id: Identifier) {
    return this.prisma.user.findUnique({ where: id.kind === 'email' ? { email: id.value } : { phone: id.value } });
  }

  async createCustomer(tx: Tx, data: Prisma.UserCreateInput): Promise<User> {
    const role = await tx.role.findUniqueOrThrow({ where: { code: ROLES.CUSTOMER } });
    const user = await tx.user.create({ data: { ...data, roles: { create: { roleId: role.id } } } });
    await tx.wallet.create({ data: { userId: user.id } });
    return user;
  }

  async register(dto: RegisterDto) {
    const email = normalizeEmail(dto.email);
    const phone = normalizePhone(dto.phone);
    if (!email && !phone) throw AppError.badRequest('CONTACT_REQUIRED', 'Email or phone number is required');
    if (phone && !/^\+\d{8,15}$/.test(phone)) throw AppError.badRequest('PHONE_INVALID', 'Invalid phone number');
    if (email && (await this.prisma.user.findUnique({ where: { email } }))) {
      throw AppError.conflict('EMAIL_TAKEN', 'Email is already registered');
    }
    if (phone && (await this.prisma.user.findUnique({ where: { phone } }))) {
      throw AppError.conflict('PHONE_TAKEN', 'Phone number is already registered');
    }
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const result = await this.prisma.tx(async (tx) => {
      const user = await this.createCustomer(tx, {
        name: dto.name,
        email,
        phone,
        passwordHash,
        passwordChangedAt: new Date(),
        preferredLanguage: dto.preferredLanguage ?? 'ar',
      });
      await this.audit.record({ action: 'user.register', entity: 'User', entityId: user.id, actorId: user.id, newValues: { email, phone } }, tx);
      return this.session(user.id, tx);
    });
    const channel: OtpChannel = email ? 'EMAIL' : 'SMS';
    const verification = await this.otp
      .request({
        target: (email ?? phone)!,
        channel,
        purpose: email ? 'VERIFY_EMAIL' : 'VERIFY_PHONE',
        userId: result.user.id,
        lang: dto.preferredLanguage,
      })
      .catch(() => undefined);
    return { ...result, verification: verification ?? { sent: false, channel } };
  }

  async login(dto: LoginDto) {
    const id = parseIdentifier(dto.identifier);
    const user = await this.findByIdentifier(id);
    const ok = await bcrypt.compare(dto.password, user?.passwordHash ?? DUMMY_HASH);
    if (!user || !user.passwordHash || !ok) {
      throw AppError.unauthorized('INVALID_CREDENTIALS', 'Invalid credentials');
    }
    await this.assertActive(user);
    this.audit.recordAsync({ action: 'auth.login', entity: 'User', entityId: user.id, actorId: user.id });
    return this.session(user.id);
  }

  /** Passwordless login & password reset codes. Never reveals whether an account exists. */
  async requestOtp(identifier: string, purpose: 'LOGIN' | 'RESET_PASSWORD', lang?: 'ar' | 'en') {
    const id = parseIdentifier(identifier);
    const user = await this.findByIdentifier(id);
    if (!user || user.status !== 'ACTIVE') {
      return { sent: true, channel: id.channel, expiresInSeconds: 0, retryAfterSeconds: 60 };
    }
    return this.otp.request({ target: id.value, channel: id.channel, purpose, userId: user.id, lang: lang ?? user.preferredLanguage });
  }

  async otpLogin(identifier: string, code: string) {
    const id = parseIdentifier(identifier);
    await this.otp.verify({ target: id.value, purpose: 'LOGIN', code });
    const user = await this.findByIdentifier(id);
    if (!user) throw AppError.unauthorized('INVALID_CREDENTIALS', 'Invalid credentials');
    await this.assertActive(user);
    // Proving control of the channel also verifies it.
    await this.prisma.user.update({
      where: { id: user.id },
      data: id.kind === 'email' ? { emailVerifiedAt: user.emailVerifiedAt ?? new Date() } : { phoneVerifiedAt: user.phoneVerifiedAt ?? new Date() },
    });
    this.audit.recordAsync({ action: 'auth.login_otp', entity: 'User', entityId: user.id, actorId: user.id });
    return this.session(user.id);
  }

  async resetPassword(dto: ResetPasswordDto) {
    const id = parseIdentifier(dto.identifier);
    await this.otp.verify({ target: id.value, purpose: 'RESET_PASSWORD', code: dto.code });
    const user = await this.findByIdentifier(id);
    if (!user) throw AppError.badRequest('OTP_INVALID', 'Invalid or expired code');
    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.prisma.tx(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, passwordChangedAt: new Date() } });
      await this.tokens.revokeAll(user.id, undefined, tx);
      await this.audit.record({ action: 'auth.password_reset', entity: 'User', entityId: user.id, actorId: user.id }, tx);
    });
    return { success: true };
  }

  async changePassword(user: AuthUser, dto: ChangePasswordDto) {
    const record = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    if (record.passwordHash) {
      if (!dto.currentPassword || !(await bcrypt.compare(dto.currentPassword, record.passwordHash))) {
        throw AppError.badRequest('CURRENT_PASSWORD_INCORRECT', 'Current password is incorrect');
      }
    }
    const passwordHash = await bcrypt.hash(dto.newPassword, BCRYPT_ROUNDS);
    await this.prisma.tx(async (tx) => {
      await tx.user.update({ where: { id: user.id }, data: { passwordHash, passwordChangedAt: new Date() } });
      if (dto.logoutOtherSessions !== false) await this.tokens.revokeAll(user.id, user.sessionId, tx);
      await this.audit.record({ action: 'auth.password_change', entity: 'User', entityId: user.id }, tx);
    });
    return { success: true };
  }

  async requestVerification(user: AuthUser, channel: 'EMAIL' | 'SMS') {
    const target = channel === 'EMAIL' ? user.email : user.phone;
    if (!target) throw AppError.badRequest('CONTACT_MISSING', 'No contact on file for this channel');
    if ((channel === 'EMAIL' && user.emailVerified) || (channel === 'SMS' && user.phoneVerified)) {
      throw AppError.conflict('ALREADY_VERIFIED', 'Already verified');
    }
    const purpose: OtpPurpose = channel === 'EMAIL' ? 'VERIFY_EMAIL' : 'VERIFY_PHONE';
    return this.otp.request({ target, channel, purpose, userId: user.id, lang: user.preferredLanguage });
  }

  async confirmVerification(user: AuthUser, channel: 'EMAIL' | 'SMS', code: string) {
    const target = channel === 'EMAIL' ? user.email : user.phone;
    if (!target) throw AppError.badRequest('CONTACT_MISSING', 'No contact on file for this channel');
    await this.otp.verify({ target, purpose: channel === 'EMAIL' ? 'VERIFY_EMAIL' : 'VERIFY_PHONE', code });
    const updated = await this.prisma.user.update({
      where: { id: user.id },
      data: channel === 'EMAIL' ? { emailVerifiedAt: new Date() } : { phoneVerifiedAt: new Date() },
      include: userWithAccess,
    });
    this.audit.recordAsync({ action: channel === 'EMAIL' ? 'user.email_verified' : 'user.phone_verified', entity: 'User', entityId: user.id });
    return toProfile(updated);
  }

  /**
   * Google sign-in: existing Google link → login; otherwise link to the account owning the same
   * Google-verified email; otherwise create a new customer (email pre-verified by Google).
   */
  async googleLogin(idToken: string) {
    const g = await this.google.verify(idToken);
    let user = await this.prisma.user.findUnique({ where: { googleId: g.googleId } });
    if (!user && g.email) {
      if (!g.emailVerified) throw AppError.forbidden('GOOGLE_EMAIL_UNVERIFIED', 'Google email is not verified');
      const existing = await this.prisma.user.findUnique({ where: { email: g.email } });
      if (existing) {
        await this.assertActive(existing);
        user = await this.prisma.user.update({
          where: { id: existing.id },
          data: { googleId: g.googleId, emailVerifiedAt: existing.emailVerifiedAt ?? new Date() },
        });
        this.audit.recordAsync({ action: 'auth.google_linked', entity: 'User', entityId: user.id, actorId: user.id });
      }
    }
    if (!user) {
      user = await this.prisma.tx(async (tx) => {
        const created = await this.createCustomer(tx, {
          name: g.name.slice(0, 120),
          email: g.email,
          emailVerifiedAt: g.email && g.emailVerified ? new Date() : null,
          googleId: g.googleId,
          avatarUrl: g.picture,
        });
        await this.audit.record({ action: 'user.register_google', entity: 'User', entityId: created.id, actorId: created.id }, tx);
        return created;
      });
    }
    await this.assertActive(user);
    return this.session(user.id);
  }

  async linkGoogle(current: AuthUser, idToken: string) {
    const g = await this.google.verify(idToken);
    const owner = await this.prisma.user.findUnique({ where: { googleId: g.googleId } });
    if (owner && owner.id !== current.id) throw AppError.conflict('GOOGLE_ALREADY_LINKED', 'This Google account is linked to another user');
    const updated = await this.prisma.user.update({ where: { id: current.id }, data: { googleId: g.googleId }, include: userWithAccess });
    this.audit.recordAsync({ action: 'auth.google_linked', entity: 'User', entityId: current.id });
    return toProfile(updated);
  }

  async refresh(refreshToken: string) {
    const rotated = await this.tokens.rotate(refreshToken);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: rotated.userId }, include: userWithAccess });
    const { userId: _ignored, ...tokens } = rotated;
    return { tokens: tokens as IssuedTokens, user: toProfile(user) };
  }

  async me(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId }, include: userWithAccess });
    return toProfile(user);
  }

  async sessions(user: AuthUser) {
    const rows = await this.prisma.session.findMany({
      where: { userId: user.id, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
      select: { id: true, ip: true, userAgent: true, createdAt: true, lastUsedAt: true, expiresAt: true },
    });
    return rows.map((s) => ({ ...s, current: s.id === user.sessionId }));
  }

  async logout(user: AuthUser) {
    await this.tokens.revokeSession(user.sessionId);
    return { success: true };
  }

  async logoutAll(user: AuthUser) {
    const revoked = await this.tokens.revokeAll(user.id);
    this.audit.recordAsync({ action: 'auth.logout_all', entity: 'User', entityId: user.id, newValues: { revoked } });
    return { success: true, revoked };
  }
}
