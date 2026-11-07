import { Body, Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiProperty, ApiPropertyOptional, ApiTags, PartialType } from '@nestjs/swagger';
import { DiscountType } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { ArrayUnique, IsArray, IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsUUID, Matches, Max, Min } from 'class-validator';
import { PERMISSIONS } from '../../common/constants/rbac';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { Db, PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import type { DiscountCandidate } from '../showtimes/pricing';

const upper = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toUpperCase() : value);

class CreatePromoCodeDto {
  @ApiProperty({ example: 'WELCOME20' }) @Transform(upper) @Matches(/^[A-Z0-9_-]{3,40}$/) code!: string;
  @ApiProperty({ enum: DiscountType }) @IsEnum(DiscountType) type!: DiscountType;
  @ApiProperty() @Type(() => Number) @IsInt() @Min(1) @Max(100_000_000) value!: number;
  @ApiProperty() @IsDateString() startsAt!: string;
  @ApiProperty() @IsDateString() endsAt!: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) maxTotalUses?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) maxUsesPerUser?: number;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minBookingValue?: number;
  @ApiPropertyOptional({ default: true }) @IsOptional() @IsBoolean() appliesToAllMovies?: boolean;
  @ApiPropertyOptional({ type: [String] }) @IsOptional() @IsArray() @ArrayUnique() @IsUUID('all', { each: true }) movieIds?: string[];
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
class UpdatePromoCodeDto extends PartialType(CreatePromoCodeDto) {}

@Injectable()
export class PromoCodesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private validate(type: DiscountType, value: number, startsAt: Date, endsAt: Date, allMovies: boolean, movieIds?: string[]) {
    if (type === 'PERCENTAGE' && value > 100) throw AppError.badRequest('DISCOUNT_PERCENT_INVALID', 'Percentage cannot exceed 100');
    if (endsAt <= startsAt) throw AppError.badRequest('DATE_RANGE_INVALID', 'End must be after start');
    if (!allMovies && !movieIds?.length) throw AppError.badRequest('PROMO_MOVIES_REQUIRED', 'Select at least one movie or apply to all movies');
  }

  list() {
    return this.prisma.promoCode.findMany({
      orderBy: { createdAt: 'desc' },
      include: { movies: { include: { movie: { select: { id: true, title: true, titleAr: true } } } } },
    });
  }

  /**
   * Validates a code for a booking. Throws a specific, localisable error when ineligible.
   * Usage counts include RESERVED (pending payment) and CONFIRMED redemptions.
   */
  async candidate(rawCode: string, movieId: string, userId: string | null, subtotal: number, db: Db = this.prisma): Promise<DiscountCandidate> {
    const code = rawCode.trim().toUpperCase();
    const promo = await db.promoCode.findUnique({ where: { code }, include: { movies: true } });
    const now = new Date();
    if (!promo || !promo.isActive) throw AppError.badRequest('PROMO_INVALID', 'Promo code is not valid');
    if (now < promo.startsAt || now > promo.endsAt) throw AppError.badRequest('PROMO_EXPIRED', 'Promo code is not active at this time');
    if (!promo.appliesToAllMovies && !promo.movies.some((m) => m.movieId === movieId)) {
      throw AppError.badRequest('PROMO_NOT_APPLICABLE', 'Promo code does not apply to this movie');
    }
    if (promo.maxTotalUses !== null && promo.usedCount >= promo.maxTotalUses) throw AppError.badRequest('PROMO_USAGE_LIMIT', 'Promo code usage limit reached');
    if (subtotal < promo.minBookingValue) {
      throw AppError.badRequest('PROMO_MIN_VALUE', 'Booking value is below the promo minimum', { minBookingValue: promo.minBookingValue });
    }
    if (userId && promo.maxUsesPerUser !== null) {
      const used = await db.promoRedemption.count({ where: { promoCodeId: promo.id, userId, status: { in: ['RESERVED', 'CONFIRMED'] } } });
      if (used >= promo.maxUsesPerUser) throw AppError.badRequest('PROMO_USER_LIMIT', 'You have already used this promo code');
    }
    return { kind: 'PROMO_CODE', id: promo.id, label: promo.code, type: promo.type, value: promo.value, minBookingValue: promo.minBookingValue };
  }

  /** Race-safe reservation: row-locks the code, re-checks per-user and total limits, increments usage. */
  async reserve(tx: Tx, promoId: string, userId: string | null, bookingId: string, amount: number): Promise<void> {
    const rows = await tx.$queryRaw<{ id: string; usedCount: number; maxTotalUses: number | null; maxUsesPerUser: number | null }[]>`
      SELECT id, "usedCount", "maxTotalUses", "maxUsesPerUser" FROM promo_codes WHERE id = ${promoId}::uuid FOR UPDATE`;
    const promo = rows[0];
    if (!promo) throw AppError.badRequest('PROMO_INVALID', 'Promo code is not valid');
    if (promo.maxTotalUses !== null && promo.usedCount >= promo.maxTotalUses) throw AppError.badRequest('PROMO_USAGE_LIMIT', 'Promo code usage limit reached');
    if (userId && promo.maxUsesPerUser !== null) {
      const used = await tx.promoRedemption.count({ where: { promoCodeId: promoId, userId, status: { in: ['RESERVED', 'CONFIRMED'] } } });
      if (used >= promo.maxUsesPerUser) throw AppError.badRequest('PROMO_USER_LIMIT', 'You have already used this promo code');
    }
    await tx.promoCode.update({ where: { id: promoId }, data: { usedCount: { increment: 1 } } });
    await tx.promoRedemption.create({ data: { promoCodeId: promoId, userId, bookingId, amount } });
  }

  async confirm(tx: Tx, bookingId: string): Promise<void> {
    await tx.promoRedemption.updateMany({ where: { bookingId, status: 'RESERVED' }, data: { status: 'CONFIRMED' } });
  }

  /** Returns a reserved/confirmed use to the pool (expired hold or cancellation). */
  async release(tx: Tx, bookingId: string): Promise<void> {
    const r = await tx.promoRedemption.findUnique({ where: { bookingId } });
    if (!r || r.status === 'RELEASED') return;
    await tx.promoRedemption.update({ where: { id: r.id }, data: { status: 'RELEASED' } });
    await tx.$executeRaw`UPDATE promo_codes SET "usedCount" = GREATEST("usedCount" - 1, 0) WHERE id = ${r.promoCodeId}::uuid`;
  }

  async create(dto: CreatePromoCodeDto) {
    const { movieIds, ...data } = dto;
    const all = dto.appliesToAllMovies ?? true;
    this.validate(dto.type, dto.value, new Date(dto.startsAt), new Date(dto.endsAt), all, movieIds);
    return this.prisma.tx(async (tx) => {
      const p = await tx.promoCode.create({
        data: {
          ...data,
          appliesToAllMovies: all,
          startsAt: new Date(dto.startsAt),
          endsAt: new Date(dto.endsAt),
          movies: !all && movieIds?.length ? { create: movieIds.map((movieId) => ({ movieId })) } : undefined,
        },
        include: { movies: true },
      });
      await this.audit.record({ action: 'promo_code.create', entity: 'PromoCode', entityId: p.id, newValues: p }, tx);
      return p;
    });
  }

  async update(id: string, dto: UpdatePromoCodeDto) {
    const { movieIds, ...data } = dto;
    return this.prisma.tx(async (tx) => {
      const before = await tx.promoCode.findUnique({ where: { id }, include: { movies: true } });
      if (!before) throw AppError.notFound('PROMO_NOT_FOUND', 'Promo code not found');
      const all = dto.appliesToAllMovies ?? before.appliesToAllMovies;
      this.validate(
        dto.type ?? before.type,
        dto.value ?? before.value,
        dto.startsAt ? new Date(dto.startsAt) : before.startsAt,
        dto.endsAt ? new Date(dto.endsAt) : before.endsAt,
        all,
        movieIds ?? before.movies.map((m) => m.movieId),
      );
      if (dto.maxTotalUses !== undefined && dto.maxTotalUses < before.usedCount) {
        throw AppError.badRequest('PROMO_LIMIT_BELOW_USAGE', 'Max uses cannot be below current usage', { usedCount: before.usedCount });
      }
      if (movieIds) {
        await tx.promoCodeMovie.deleteMany({ where: { promoCodeId: id } });
        if (!all && movieIds.length) await tx.promoCodeMovie.createMany({ data: movieIds.map((movieId) => ({ promoCodeId: id, movieId })) });
      }
      const p = await tx.promoCode.update({
        where: { id },
        data: { ...data, startsAt: dto.startsAt ? new Date(dto.startsAt) : undefined, endsAt: dto.endsAt ? new Date(dto.endsAt) : undefined },
        include: { movies: true },
      });
      await this.audit.record({ action: 'promo_code.update', entity: 'PromoCode', entityId: id, oldValues: before, newValues: p }, tx);
      return p;
    });
  }

  async remove(id: string) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.promoCode.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('PROMO_NOT_FOUND', 'Promo code not found');
      if (before.usedCount > 0 || (await tx.promoRedemption.count({ where: { promoCodeId: id } })) > 0) {
        const p = await tx.promoCode.update({ where: { id }, data: { isActive: false } });
        await this.audit.record({ action: 'promo_code.disable', entity: 'PromoCode', entityId: id, oldValues: before, newValues: p, reason: 'Has redemptions; disabled instead of deleted' }, tx);
        return { success: true, deactivated: true };
      }
      await tx.promoCode.delete({ where: { id } });
      await this.audit.record({ action: 'promo_code.delete', entity: 'PromoCode', entityId: id, oldValues: before }, tx);
      return { success: true, deactivated: false };
    });
  }
}

@ApiTags('promo-codes')
@ApiBearerAuth()
@Controller('promo-codes')
class PromoCodesController {
  constructor(private readonly promos: PromoCodesService) {}

  @RequirePermissions(PERMISSIONS.PROMO_CODES_MANAGE)
  @Get()
  list() {
    return this.promos.list();
  }

  @RequirePermissions(PERMISSIONS.PROMO_CODES_MANAGE)
  @Post()
  create(@Body() dto: CreatePromoCodeDto) {
    return this.promos.create(dto);
  }

  @RequirePermissions(PERMISSIONS.PROMO_CODES_MANAGE)
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePromoCodeDto) {
    return this.promos.update(id, dto);
  }

  @RequirePermissions(PERMISSIONS.PROMO_CODES_MANAGE)
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.promos.remove(id);
  }
}

@Module({ controllers: [PromoCodesController], providers: [PromoCodesService], exports: [PromoCodesService] })
export class PromoCodesModule {}
