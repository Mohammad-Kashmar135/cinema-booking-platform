import { Body, Controller, Delete, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags, PartialType } from '@nestjs/swagger';
import { DiscountType } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { PERMISSIONS } from '../../common/constants/rbac';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { formatMoney } from '../../common/utils/format';
import { Db, PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import type { DiscountCandidate } from '../showtimes/pricing';

class CreateDiscountDto {
  @ApiProperty() @IsString() @Length(1, 120) nameEn!: string;
  @ApiProperty() @IsString() @Length(1, 120) nameAr!: string;
  @ApiProperty({ enum: DiscountType }) @IsEnum(DiscountType) type!: DiscountType;
  @ApiProperty({ description: 'Percent (1-100) or fixed SYP' }) @Type(() => Number) @IsInt() @Min(1) @Max(100_000_000) value!: number;
  @ApiPropertyOptional({ description: 'Movie-specific; omit for all movies' }) @IsOptional() @IsUUID() movieId?: string;
  @ApiProperty() @IsDateString() startsAt!: string;
  @ApiProperty() @IsDateString() endsAt!: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(0) minBookingValue?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
  @ApiPropertyOptional({ description: 'Send a discount alert to customers' }) @IsOptional() @IsBoolean() notifyCustomers?: boolean;
}
class UpdateDiscountDto extends PartialType(CreateDiscountDto) {}

@Injectable()
export class DiscountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  private validate(type: DiscountType, value: number, startsAt: Date, endsAt: Date) {
    if (type === 'PERCENTAGE' && value > 100) throw AppError.badRequest('DISCOUNT_PERCENT_INVALID', 'Percentage cannot exceed 100');
    if (endsAt <= startsAt) throw AppError.badRequest('DATE_RANGE_INVALID', 'End must be after start');
  }

  list() {
    return this.prisma.discount.findMany({ orderBy: { createdAt: 'desc' }, include: { movie: { select: { id: true, title: true, titleAr: true } } } });
  }

  /** Active automatic discounts relevant to a movie (movie-specific or global). */
  activeFor(movieId?: string, now = new Date(), db: Db = this.prisma) {
    return db.discount.findMany({
      where: {
        isActive: true,
        startsAt: { lte: now },
        endsAt: { gte: now },
        OR: movieId ? [{ movieId: null }, { movieId }] : undefined,
      },
      include: { movie: { select: { id: true, title: true, titleAr: true } } },
    });
  }

  async candidates(movieId: string, db: Db = this.prisma): Promise<DiscountCandidate[]> {
    const rows = await this.activeFor(movieId, new Date(), db);
    return rows.map((d) => ({ kind: 'DISCOUNT', id: d.id, label: d.nameEn, type: d.type, value: d.value, minBookingValue: d.minBookingValue }));
  }

  async create(dto: CreateDiscountDto) {
    const { notifyCustomers, ...data } = dto;
    this.validate(dto.type, dto.value, new Date(dto.startsAt), new Date(dto.endsAt));
    const discount = await this.prisma.tx(async (tx) => {
      const d = await tx.discount.create({ data: { ...data, startsAt: new Date(dto.startsAt), endsAt: new Date(dto.endsAt) }, include: { movie: true } });
      await this.audit.record({ action: 'discount.create', entity: 'Discount', entityId: d.id, newValues: d }, tx);
      return d;
    });
    if (notifyCustomers && discount.isActive) {
      this.notifications.broadcastToCustomers(
        'DISCOUNT_ALERT',
        {
          discount: discount.type === 'PERCENTAGE' ? `${discount.value}%` : formatMoney(discount.value),
          movie: discount.movie?.title ?? '—',
          endsAt: discount.endsAt.toISOString().slice(0, 10),
        },
        { discountId: discount.id, movieId: discount.movieId },
      );
    }
    return discount;
  }

  async update(id: string, dto: UpdateDiscountDto) {
    const { notifyCustomers: _n, ...data } = dto;
    return this.prisma.tx(async (tx) => {
      const before = await tx.discount.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('DISCOUNT_NOT_FOUND', 'Discount not found');
      this.validate(
        dto.type ?? before.type,
        dto.value ?? before.value,
        dto.startsAt ? new Date(dto.startsAt) : before.startsAt,
        dto.endsAt ? new Date(dto.endsAt) : before.endsAt,
      );
      const d = await tx.discount.update({
        where: { id },
        data: { ...data, startsAt: dto.startsAt ? new Date(dto.startsAt) : undefined, endsAt: dto.endsAt ? new Date(dto.endsAt) : undefined },
      });
      await this.audit.record({ action: 'discount.update', entity: 'Discount', entityId: id, oldValues: before, newValues: d }, tx);
      return d;
    });
  }

  async remove(id: string) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.discount.findUnique({ where: { id }, include: { _count: { select: { bookings: true } } } });
      if (!before) throw AppError.notFound('DISCOUNT_NOT_FOUND', 'Discount not found');
      if (before._count.bookings > 0) {
        const d = await tx.discount.update({ where: { id }, data: { isActive: false } });
        await this.audit.record({ action: 'discount.deactivate', entity: 'Discount', entityId: id, oldValues: before, newValues: d, reason: 'Used by bookings; deactivated instead of deleted' }, tx);
        return { success: true, deactivated: true };
      }
      await tx.discount.delete({ where: { id } });
      await this.audit.record({ action: 'discount.delete', entity: 'Discount', entityId: id, oldValues: before }, tx);
      return { success: true, deactivated: false };
    });
  }
}

@ApiTags('discounts')
@Controller('discounts')
class DiscountsController {
  constructor(private readonly discounts: DiscountsService) {}

  @Public()
  @Get('active')
  @ApiOperation({ summary: 'Currently active automatic discounts' })
  active(@Query('movieId') movieId?: string) {
    return this.discounts.activeFor(movieId && /^[0-9a-f-]{36}$/i.test(movieId) ? movieId : undefined);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.DISCOUNTS_MANAGE)
  @Get()
  list() {
    return this.discounts.list();
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.DISCOUNTS_MANAGE)
  @Post()
  create(@Body() dto: CreateDiscountDto) {
    return this.discounts.create(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.DISCOUNTS_MANAGE)
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateDiscountDto) {
    return this.discounts.update(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.DISCOUNTS_MANAGE)
  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.discounts.remove(id);
  }
}

@Module({ controllers: [DiscountsController], providers: [DiscountsService], exports: [DiscountsService] })
export class DiscountsModule {}
