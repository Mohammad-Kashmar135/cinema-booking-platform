import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { ROLES } from '../../common/constants/rbac';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { normalizeEmail, normalizePhone } from '../../common/utils/normalize';
import { toProfile, userWithAccess } from '../../common/utils/profile';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { OtpService } from '../auth/otp.service';
import { TokenService } from '../auth/token.service';
import {
  CustomerQueryDto,
  DeleteAccountConfirmDto,
  ModerateCustomerDto,
  UpdateProfileDto,
} from './users.dto';

@Injectable()
export class UsersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly otp: OtpService,
    private readonly tokens: TokenService,
    private readonly storage: StorageService,
    private readonly audit: AuditService,
  ) {}

  private async profile(id: string) {
    return toProfile(await this.prisma.user.findUniqueOrThrow({ where: { id }, include: userWithAccess }));
  }

  async updateProfile(user: AuthUser, dto: UpdateProfileDto) {
    const before = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    await this.prisma.user.update({ where: { id: user.id }, data: { name: dto.name, preferredLanguage: dto.preferredLanguage, preferredTheme: dto.preferredTheme } });
    this.audit.recordAsync({
      action: 'user.update_profile',
      entity: 'User',
      entityId: user.id,
      oldValues: { name: before.name, preferredLanguage: before.preferredLanguage, preferredTheme: before.preferredTheme },
      newValues: dto,
    });
    return this.profile(user.id);
  }

  /** Changing a contact resets its verification and sends a fresh code. */
  async changeEmail(user: AuthUser, rawEmail: string) {
    const email = normalizeEmail(rawEmail)!;
    if (email === user.email) throw AppError.badRequest('UNCHANGED', 'This is already your email');
    const taken = await this.prisma.user.findUnique({ where: { email } });
    if (taken) throw AppError.conflict('EMAIL_TAKEN', 'Email is already registered');
    await this.prisma.user.update({ where: { id: user.id }, data: { email, emailVerifiedAt: null } });
    this.audit.recordAsync({ action: 'user.change_email', entity: 'User', entityId: user.id, oldValues: { email: user.email }, newValues: { email } });
    const verification = await this.otp.request({ target: email, channel: 'EMAIL', purpose: 'VERIFY_EMAIL', userId: user.id, lang: user.preferredLanguage });
    return { user: await this.profile(user.id), verification };
  }

  async changePhone(user: AuthUser, rawPhone: string) {
    const phone = normalizePhone(rawPhone)!;
    if (!/^\+\d{8,15}$/.test(phone)) throw AppError.badRequest('PHONE_INVALID', 'Invalid phone number');
    if (phone === user.phone) throw AppError.badRequest('UNCHANGED', 'This is already your phone number');
    const taken = await this.prisma.user.findUnique({ where: { phone } });
    if (taken) throw AppError.conflict('PHONE_TAKEN', 'Phone number is already registered');
    await this.prisma.user.update({ where: { id: user.id }, data: { phone, phoneVerifiedAt: null } });
    this.audit.recordAsync({ action: 'user.change_phone', entity: 'User', entityId: user.id, oldValues: { phone: user.phone }, newValues: { phone } });
    const verification = await this.otp.request({ target: phone, channel: 'SMS', purpose: 'VERIFY_PHONE', userId: user.id, lang: user.preferredLanguage });
    return { user: await this.profile(user.id), verification };
  }

  async setAvatar(user: AuthUser, file: Express.Multer.File) {
    const stored = await this.storage.storeUpload('avatars', file, ['image']);
    const before = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    await this.prisma.user.update({ where: { id: user.id }, data: { avatarUrl: stored.url } });
    if (before.avatarUrl?.includes('/avatars/')) await this.storage.remove(before.avatarUrl.split('/uploads/')[1]);
    return this.profile(user.id);
  }

  async removeAvatar(user: AuthUser) {
    await this.prisma.user.update({ where: { id: user.id }, data: { avatarUrl: null } });
    return this.profile(user.id);
  }

  async requestDeletion(user: AuthUser, channel: 'EMAIL' | 'SMS') {
    const target = channel === 'EMAIL' ? user.email : user.phone;
    if (!target) throw AppError.badRequest('CONTACT_MISSING', 'No contact on file for this channel');
    return this.otp.request({ target, channel, purpose: 'DELETE_ACCOUNT', userId: user.id, lang: user.preferredLanguage });
  }

  /**
   * Account deletion = anonymisation. Personal identifiers are erased; bookings, payments,
   * refunds and wallet ledger rows are retained for legal/financial record keeping.
   */
  async confirmDeletion(user: AuthUser, dto: DeleteAccountConfirmDto) {
    if (user.isStaff) throw AppError.forbidden('STAFF_ACCOUNT', 'Staff accounts are managed by the Super Admin');
    const target = dto.channel === 'EMAIL' ? user.email : user.phone;
    if (!target) throw AppError.badRequest('CONTACT_MISSING', 'No contact on file for this channel');
    await this.otp.verify({ target, purpose: 'DELETE_ACCOUNT', code: dto.code });
    const wallet = await this.prisma.wallet.findUnique({ where: { userId: user.id } });
    if (wallet && wallet.balance > 0 && !dto.acknowledgeWalletForfeit) {
      throw AppError.conflict('WALLET_NOT_EMPTY', 'Wallet still has a balance', { balance: wallet.balance });
    }
    const upcoming = await this.prisma.booking.count({
      where: { userId: user.id, status: 'CONFIRMED', showtime: { startsAt: { gt: new Date() } } },
    });
    await this.prisma.tx(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          name: 'Deleted user',
          email: null,
          phone: null,
          passwordHash: null,
          googleId: null,
          avatarUrl: null,
          emailVerifiedAt: null,
          phoneVerifiedAt: null,
          status: 'DELETED',
          statusChangedAt: new Date(),
          anonymizedAt: new Date(),
        },
      });
      // Booking contact snapshots are not needed once the account is gone; amounts and seats stay.
      await tx.booking.updateMany({ where: { userId: user.id }, data: { customerName: 'Deleted user', customerEmail: null, customerPhone: null } });
      await tx.notification.deleteMany({ where: { userId: user.id } });
      await tx.otpCode.deleteMany({ where: { userId: user.id } });
      await tx.seatAlert.deleteMany({ where: { userId: user.id } });
      await this.tokens.revokeAll(user.id, undefined, tx);
      await this.audit.record(
        {
          action: 'user.delete_account',
          entity: 'User',
          entityId: user.id,
          newValues: { anonymized: true, walletBalanceForfeited: wallet?.balance ?? 0, upcomingBookingsRetained: upcoming },
        },
        tx,
      );
    });
    return { success: true };
  }

  // ───────── Admin: customers ─────────

  async listCustomers(q: CustomerQueryDto) {
    const s = q.search?.trim();
    const where: Prisma.UserWhereInput = {
      roles: { some: { role: { code: ROLES.CUSTOMER } } },
      status: q.status,
      OR: s
        ? [
            { name: { contains: s, mode: 'insensitive' } },
            { email: { contains: s.toLowerCase() } },
            { phone: { contains: s.replace(/\s/g, '') } },
          ]
        : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(q),
        select: {
          id: true, name: true, email: true, phone: true, status: true, statusReason: true, statusChangedAt: true,
          emailVerifiedAt: true, phoneVerifiedAt: true, createdAt: true,
          wallet: { select: { balance: true } },
          _count: { select: { bookings: true } },
        },
      }),
      this.prisma.user.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  async getCustomer(id: string) {
    const user = await this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true, name: true, email: true, phone: true, status: true, statusReason: true, statusChangedAt: true,
        emailVerifiedAt: true, phoneVerifiedAt: true, createdAt: true, preferredLanguage: true,
        wallet: { select: { id: true, balance: true } },
        bookings: {
          take: 20,
          orderBy: { createdAt: 'desc' },
          select: { id: true, bookingNumber: true, status: true, total: true, createdAt: true, showtime: { select: { startsAt: true, movie: { select: { title: true } } } } },
        },
      },
    });
    if (!user) throw AppError.notFound('USER_NOT_FOUND', 'User not found');
    return user;
  }

  async moderate(id: string, dto: ModerateCustomerDto) {
    const target = await this.prisma.user.findUnique({ where: { id }, include: { roles: { include: { role: true } } } });
    if (!target) throw AppError.notFound('USER_NOT_FOUND', 'User not found');
    if (target.roles.some((r) => r.role.code !== ROLES.CUSTOMER)) {
      throw AppError.forbidden('NOT_A_CUSTOMER', 'Staff accounts are managed in staff management');
    }
    if (target.status === 'DELETED') throw AppError.badRequest('ACCOUNT_DELETED', 'Account was deleted');
    if (dto.status === 'BANNED' && !dto.reason?.trim()) throw AppError.badRequest('REASON_REQUIRED', 'A ban reason is required');
    await this.prisma.tx(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { status: dto.status, statusReason: dto.reason ?? null, statusChangedAt: new Date() },
      });
      if (dto.status !== 'ACTIVE') await this.tokens.revokeAll(id, undefined, tx);
      await this.audit.record(
        {
          action: `customer.${dto.status.toLowerCase()}`,
          entity: 'User',
          entityId: id,
          oldValues: { status: target.status, reason: target.statusReason },
          newValues: { status: dto.status, reason: dto.reason },
          reason: dto.reason,
        },
        tx,
      );
    });
    return this.getCustomer(id);
  }
}
