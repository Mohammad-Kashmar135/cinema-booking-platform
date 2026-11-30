import { Injectable } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { ROLES, STAFF_ROLES } from '../../common/constants/rbac';
import { AppError } from '../../common/errors/app-error';
import { normalizeEmail, normalizePhone } from '../../common/utils/normalize';
import { toProfile, userWithAccess } from '../../common/utils/profile';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { BCRYPT_ROUNDS } from '../auth/auth.service';
import { TokenService } from '../auth/token.service';
import { CreateStaffDto, UpdateStaffDto } from './admin.dto';

@Injectable()
export class AdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
  ) {}

  async listStaff() {
    const users = await this.prisma.user.findMany({
      where: { roles: { some: { role: { code: { in: STAFF_ROLES } } } } },
      include: userWithAccess,
      orderBy: { createdAt: 'asc' },
    });
    return users.map(toProfile);
  }

  private async loadStaff(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, include: userWithAccess });
    if (!user || !user.roles.some((r) => (STAFF_ROLES as string[]).includes(r.role.code))) {
      throw AppError.notFound('STAFF_NOT_FOUND', 'Staff member not found');
    }
    if (user.roles.some((r) => r.role.code === ROLES.SUPER_ADMIN)) {
      throw AppError.forbidden('SUPER_ADMIN_PROTECTED', 'Super Admin accounts cannot be modified here');
    }
    return user;
  }

  /** Staff accounts always carry exactly the STAFF_SCANNER role. */
  private async assignStaffRole(tx: Tx, userId: string) {
    const role = await tx.role.findUniqueOrThrow({ where: { code: ROLES.STAFF_SCANNER } });
    await tx.userRole.create({ data: { userId, roleId: role.id } });
  }

  async createStaff(dto: CreateStaffDto) {
    const email = normalizeEmail(dto.email)!;
    const phone = normalizePhone(dto.phone);
    if (await this.prisma.user.findUnique({ where: { email } })) throw AppError.conflict('EMAIL_TAKEN', 'Email is already registered');
    if (phone && (await this.prisma.user.findUnique({ where: { phone } }))) throw AppError.conflict('PHONE_TAKEN', 'Phone is already registered');
    const passwordHash = await bcrypt.hash(dto.password, BCRYPT_ROUNDS);
    const id = await this.prisma.tx(async (tx) => {
      const user = await tx.user.create({
        data: { name: dto.name, email, phone, passwordHash, passwordChangedAt: new Date(), emailVerifiedAt: new Date(), preferredLanguage: 'ar' },
      });
      await this.assignStaffRole(tx, user.id);
      await this.audit.record({ action: 'staff.create', entity: 'User', entityId: user.id, newValues: { name: dto.name, email, phone, roles: [ROLES.STAFF_SCANNER] } }, tx);
      return user.id;
    });
    return toProfile(await this.prisma.user.findUniqueOrThrow({ where: { id }, include: userWithAccess }));
  }

  async updateStaff(id: string, dto: UpdateStaffDto) {
    const before = await this.loadStaff(id);
    const email = dto.email ? normalizeEmail(dto.email)! : undefined;
    const phone = dto.phone ? normalizePhone(dto.phone)! : undefined;
    if (email && email !== before.email && (await this.prisma.user.findUnique({ where: { email } }))) {
      throw AppError.conflict('EMAIL_TAKEN', 'Email is already registered');
    }
    if (phone && phone !== before.phone && (await this.prisma.user.findUnique({ where: { phone } }))) {
      throw AppError.conflict('PHONE_TAKEN', 'Phone is already registered');
    }
    await this.prisma.tx(async (tx) => {
      await tx.user.update({
        where: { id },
        data: { name: dto.name, email, phone, status: dto.status, statusChangedAt: dto.status ? new Date() : undefined },
      });
      if (dto.status === 'DISABLED') await this.tokens.revokeAll(id, undefined, tx);
      await this.audit.record(
        {
          action: 'staff.update',
          entity: 'User',
          entityId: id,
          oldValues: { ...toProfile(before) },
          newValues: dto,
        },
        tx,
      );
    });
    return toProfile(await this.prisma.user.findUniqueOrThrow({ where: { id }, include: userWithAccess }));
  }

  async setPassword(id: string, password: string) {
    await this.loadStaff(id);
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    await this.prisma.tx(async (tx) => {
      await tx.user.update({ where: { id }, data: { passwordHash, passwordChangedAt: new Date() } });
      await this.tokens.revokeAll(id, undefined, tx);
      await this.audit.record({ action: 'staff.set_password', entity: 'User', entityId: id }, tx);
    });
    return { success: true };
  }

  /** Lightweight operational overview for the admin dashboard landing page. */
  async dashboard() {
    const now = new Date();
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const endOfDay = new Date(startOfDay.getTime() + 86_400_000);
    const [todayRevenue, todayTickets, upcoming, pendingSupport, activeHolds, customers] = await Promise.all([
      this.prisma.booking.aggregate({ _sum: { total: true }, where: { status: 'CONFIRMED', confirmedAt: { gte: startOfDay, lt: endOfDay } } }),
      this.prisma.bookingSeat.count({ where: { status: 'SOLD', booking: { confirmedAt: { gte: startOfDay, lt: endOfDay } } } }),
      this.prisma.showtime.findMany({
        where: { status: 'SCHEDULED', startsAt: { gte: now } },
        orderBy: { startsAt: 'asc' },
        take: 8,
        include: { movie: { select: { title: true, titleAr: true } }, hall: { select: { nameEn: true, nameAr: true } }, _count: { select: { bookingSeats: { where: { status: 'SOLD' } } } } },
      }),
      this.prisma.supportTicket.count({ where: { status: { not: 'RESOLVED' } } }),
      this.prisma.booking.count({ where: { status: 'PENDING_PAYMENT', holdExpiresAt: { gt: now } } }),
      this.prisma.user.count({ where: { roles: { some: { role: { code: ROLES.CUSTOMER } } }, status: 'ACTIVE' } }),
    ]);
    const capacity = await this.prisma.seat.count({ where: { isActive: true } });
    return {
      todayRevenue: todayRevenue._sum.total ?? 0,
      todayTickets,
      pendingSupport,
      activeHolds,
      activeCustomers: customers,
      upcomingShowtimes: upcoming.map((s) => ({
        id: s.id,
        startsAt: s.startsAt,
        movie: s.movie,
        hall: s.hall,
        sold: s._count.bookingSeats,
        capacity,
      })),
    };
  }
}
