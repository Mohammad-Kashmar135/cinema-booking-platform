import { Body, CanActivate, Controller, ExecutionContext, Get, Global, HttpCode, Inject, Injectable, Logger, Module, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Interval } from '@nestjs/schedule';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { MaintenanceWindow } from '@prisma/client';
import { IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { CurrentUser, MAINTENANCE_EXEMPT_KEY, MaintenanceExempt, Public, SuperAdminOnly } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';

class ScheduleDto {
  @ApiProperty() @IsDateString() startsAt!: string;
  @ApiProperty() @IsDateString() endsAt!: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) messageEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) messageAr?: string;
}

/**
 * Maintenance windows start and end automatically from their schedule (evaluated on every
 * request with a short cache) and can be terminated early. Staff keep full access.
 */
@Injectable()
export class MaintenanceService {
  private readonly logger = new Logger(MaintenanceService.name);
  private cache?: { at: number; value: MaintenanceWindow | null };

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async active(now = new Date()): Promise<MaintenanceWindow | null> {
    if (this.cache && Date.now() - this.cache.at < 3_000) return this.cache.value;
    const value = await this.prisma.maintenanceWindow.findFirst({
      where: { status: { in: ['SCHEDULED', 'ACTIVE'] }, startsAt: { lte: now }, endsAt: { gt: now }, endedEarlyAt: null },
      orderBy: { startsAt: 'asc' },
    });
    this.cache = { at: Date.now(), value };
    return value;
  }

  invalidate() {
    this.cache = undefined;
  }

  async status() {
    const w = await this.active();
    const upcoming = await this.prisma.maintenanceWindow.findFirst({ where: { status: 'SCHEDULED', startsAt: { gt: new Date() } }, orderBy: { startsAt: 'asc' } });
    return {
      active: Boolean(w),
      window: w ? { startsAt: w.startsAt, endsAt: w.endsAt, messageEn: w.messageEn, messageAr: w.messageAr } : null,
      upcoming: upcoming ? { startsAt: upcoming.startsAt, endsAt: upcoming.endsAt, messageEn: upcoming.messageEn, messageAr: upcoming.messageAr } : null,
    };
  }

  list() {
    return this.prisma.maintenanceWindow.findMany({ orderBy: { startsAt: 'desc' }, take: 100, include: { createdBy: { select: { name: true } } } });
  }

  async schedule(dto: ScheduleDto, actorId: string) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (endsAt <= startsAt) throw AppError.badRequest('DATE_RANGE_INVALID', 'End must be after start');
    if (endsAt <= new Date()) throw AppError.badRequest('MAINTENANCE_IN_PAST', 'Window must end in the future');
    const overlap = await this.prisma.maintenanceWindow.findFirst({
      where: { status: { in: ['SCHEDULED', 'ACTIVE'] }, endedEarlyAt: null, startsAt: { lt: endsAt }, endsAt: { gt: startsAt } },
    });
    if (overlap) throw AppError.conflict('MAINTENANCE_OVERLAP', 'Overlaps another maintenance window');
    const w = await this.prisma.tx(async (tx) => {
      const created = await tx.maintenanceWindow.create({ data: { startsAt, endsAt, messageEn: dto.messageEn, messageAr: dto.messageAr, createdById: actorId } });
      await this.audit.record({ action: 'maintenance.schedule', entity: 'MaintenanceWindow', entityId: created.id, newValues: created }, tx);
      return created;
    });
    this.invalidate();
    return w;
  }

  async endEarly(id: string) {
    const w = await this.prisma.maintenanceWindow.findUnique({ where: { id } });
    if (!w) throw AppError.notFound('MAINTENANCE_NOT_FOUND', 'Window not found');
    if (!['SCHEDULED', 'ACTIVE'].includes(w.status) || w.endedEarlyAt) throw AppError.conflict('MAINTENANCE_NOT_ACTIVE', 'Window is not active or scheduled');
    const now = new Date();
    const status = w.startsAt > now ? 'CANCELLED' : 'COMPLETED';
    const updated = await this.prisma.tx(async (tx) => {
      const u = await tx.maintenanceWindow.update({ where: { id }, data: { status, endedEarlyAt: status === 'COMPLETED' ? now : null } });
      await this.audit.record({ action: status === 'CANCELLED' ? 'maintenance.cancel' : 'maintenance.end_early', entity: 'MaintenanceWindow', entityId: id, oldValues: { status: w.status }, newValues: { status } }, tx);
      return u;
    });
    this.invalidate();
    return updated;
  }

  /** Records automatic start/end transitions for the audit trail. */
  @Interval('maintenance-transitions', 30_000)
  async transitionJob() {
    if (!this.config.jobsEnabled) return;
    await this.applyTransitions().catch((err) => this.logger.error({ msg: 'maintenance transition failed', err: String(err) }));
  }

  async applyTransitions(now = new Date()) {
    const starting = await this.prisma.maintenanceWindow.findMany({ where: { status: 'SCHEDULED', startsAt: { lte: now }, endsAt: { gt: now } } });
    for (const w of starting) {
      await this.prisma.maintenanceWindow.update({ where: { id: w.id }, data: { status: 'ACTIVE' } });
      await this.audit.record({ action: 'maintenance.auto_start', entity: 'MaintenanceWindow', entityId: w.id, actorId: null, actorLabel: 'system' });
    }
    const ending = await this.prisma.maintenanceWindow.findMany({ where: { status: { in: ['SCHEDULED', 'ACTIVE'] }, endsAt: { lte: now } } });
    for (const w of ending) {
      await this.prisma.maintenanceWindow.update({ where: { id: w.id }, data: { status: 'COMPLETED' } });
      await this.audit.record({ action: 'maintenance.auto_end', entity: 'MaintenanceWindow', entityId: w.id, actorId: null, actorLabel: 'system' });
    }
    if (starting.length || ending.length) this.invalidate();
  }
}

/** Global guard: during maintenance only staff and explicitly exempt routes are reachable. */
@Injectable()
export class MaintenanceGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly maintenance: MaintenanceService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const exempt = this.reflector.getAllAndOverride<boolean>(MAINTENANCE_EXEMPT_KEY, [context.getHandler(), context.getClass()]);
    if (exempt) return true;
    const user = context.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (user?.isStaff) return true;
    const w = await this.maintenance.active();
    if (!w) return true;
    throw new AppError(503, 'MAINTENANCE_MODE', 'The platform is under maintenance', {
      endsAt: w.endsAt,
      messageEn: w.messageEn,
      messageAr: w.messageAr,
    });
  }
}

@ApiTags('maintenance')
@MaintenanceExempt()
@Controller('maintenance')
class MaintenanceController {
  constructor(private readonly maintenance: MaintenanceService) {}

  @Public()
  @Get('status')
  @ApiOperation({ summary: 'Current/upcoming maintenance window' })
  status() {
    return this.maintenance.status();
  }

  @ApiBearerAuth()
  @SuperAdminOnly()
  @Get()
  list() {
    return this.maintenance.list();
  }

  @ApiBearerAuth()
  @SuperAdminOnly()
  @Post()
  @ApiOperation({ summary: 'Schedule a maintenance window (starts and ends automatically)' })
  schedule(@Body() dto: ScheduleDto, @CurrentUser() user: AuthUser) {
    return this.maintenance.schedule(dto, user.id);
  }

  @ApiBearerAuth()
  @SuperAdminOnly()
  @HttpCode(200)
  @Post(':id/end')
  @ApiOperation({ summary: 'End early (or cancel if not yet started)' })
  end(@Param('id', ParseUUIDPipe) id: string) {
    return this.maintenance.endEarly(id);
  }
}

@Global()
@Module({ controllers: [MaintenanceController], providers: [MaintenanceService, MaintenanceGuard], exports: [MaintenanceService, MaintenanceGuard] })
export class MaintenanceModule {}
