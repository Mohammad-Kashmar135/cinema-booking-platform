import { Body, Controller, Get, Injectable, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Prisma, SupportCategory, SupportStatus } from '@prisma/client';
import { IsEnum, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { PERMISSIONS } from '../../common/constants/rbac';
import { paginate, PaginationQueryDto, skipTake } from '../../common/dto/pagination.dto';
import { CurrentUser, Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { humanCode } from '../../common/utils/crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { hasPermission } from '../auth/user-context.service';
import { SettingsService } from '../settings/settings.service';

class CreateTicketDto {
  @ApiProperty({ enum: SupportCategory }) @IsEnum(SupportCategory) category!: SupportCategory;
  @ApiProperty() @IsString() @Length(3, 200) subject!: string;
  @ApiProperty() @IsString() @Length(3, 5000) message!: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() bookingId?: string;
}
class ReplyDto {
  @ApiProperty() @IsString() @Length(1, 5000) message!: string;
}
class StatusDto {
  @ApiProperty({ enum: SupportStatus }) @IsEnum(SupportStatus) status!: SupportStatus;
}
class SupportQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: SupportStatus }) @IsOptional() @IsEnum(SupportStatus) status?: SupportStatus;
  @ApiPropertyOptional({ enum: SupportCategory }) @IsOptional() @IsEnum(SupportCategory) category?: SupportCategory;
}

/** Private support tickets: visible only to their owner and staff holding support.manage. */
@Injectable()
export class SupportService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  private canManage(user: AuthUser) {
    return hasPermission(user, PERMISSIONS.SUPPORT_MANAGE);
  }

  async create(user: AuthUser, dto: CreateTicketDto) {
    if (dto.bookingId) {
      const b = await this.prisma.booking.findUnique({ where: { id: dto.bookingId } });
      if (!b || b.userId !== user.id) throw AppError.badRequest('BOOKING_NOT_FOUND', 'Booking not found');
    }
    return this.prisma.supportTicket.create({
      data: {
        number: humanCode('ST', 7),
        userId: user.id,
        category: dto.category,
        subject: dto.subject,
        bookingId: dto.bookingId,
        messages: { create: { authorId: user.id, body: dto.message, isStaff: false } },
      },
      include: { messages: true },
    });
  }

  async list(user: AuthUser, q: SupportQueryDto, all: boolean) {
    if (all && !this.canManage(user)) throw AppError.forbidden('PERMISSION_DENIED', 'Insufficient permissions');
    const s = q.search?.trim();
    const where: Prisma.SupportTicketWhereInput = {
      userId: all ? undefined : user.id,
      status: q.status,
      category: q.category,
      OR: s ? [{ number: { contains: s.toUpperCase() } }, { subject: { contains: s, mode: 'insensitive' } }, { user: { name: { contains: s, mode: 'insensitive' } } }] : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.supportTicket.findMany({
        where,
        orderBy: { updatedAt: 'desc' },
        ...skipTake(q),
        include: { user: { select: { id: true, name: true, email: true, phone: true } }, _count: { select: { messages: true } } },
      }),
      this.prisma.supportTicket.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  async get(user: AuthUser, id: string) {
    const t = await this.prisma.supportTicket.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, name: true, email: true, phone: true } },
        messages: { orderBy: { createdAt: 'asc' }, include: { author: { select: { id: true, name: true } } } },
      },
    });
    if (!t || (t.userId !== user.id && !this.canManage(user))) throw AppError.notFound('SUPPORT_TICKET_NOT_FOUND', 'Ticket not found');
    return t;
  }

  async reply(user: AuthUser, id: string, message: string) {
    const t = await this.get(user, id);
    const isStaff = t.userId !== user.id;
    await this.prisma.tx(async (tx) => {
      await tx.supportMessage.create({ data: { ticketId: id, authorId: user.id, body: message, isStaff } });
      await tx.supportTicket.update({
        where: { id },
        data: { status: isStaff && t.status === 'NEW' ? 'IN_PROGRESS' : !isStaff && t.status === 'RESOLVED' ? 'IN_PROGRESS' : undefined, updatedAt: new Date() },
      });
    });
    return this.get(user, id);
  }

  async setStatus(user: AuthUser, id: string, status: SupportStatus) {
    const before = await this.get(user, id);
    await this.prisma.supportTicket.update({ where: { id }, data: { status } });
    this.audit.recordAsync({ action: 'support.status', entity: 'SupportTicket', entityId: id, oldValues: { status: before.status }, newValues: { status } });
    return this.get(user, id);
  }

  async contact() {
    const w = await this.settings.get('whatsapp');
    const digits = w.number.replace(/\D/g, '');
    return {
      whatsapp: w.enabled
        ? { number: w.number, linkEn: `https://wa.me/${digits}?text=${encodeURIComponent(w.messageEn)}`, linkAr: `https://wa.me/${digits}?text=${encodeURIComponent(w.messageAr)}` }
        : null,
      categories: Object.values(SupportCategory),
    };
  }
}

@ApiTags('support')
@Controller('support')
class SupportController {
  constructor(private readonly support: SupportService) {}

  @Public()
  @Get('contact')
  @ApiOperation({ summary: 'WhatsApp contact (number + prefilled message) and categories' })
  contact() {
    return this.support.contact();
  }

  @ApiBearerAuth()
  @Post('tickets')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateTicketDto) {
    return this.support.create(user, dto);
  }

  @ApiBearerAuth()
  @Get('tickets')
  @ApiOperation({ summary: 'My support tickets' })
  mine(@CurrentUser() user: AuthUser, @Query() q: SupportQueryDto) {
    return this.support.list(user, q, false);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SUPPORT_MANAGE)
  @Get('admin/tickets')
  all(@CurrentUser() user: AuthUser, @Query() q: SupportQueryDto) {
    return this.support.list(user, q, true);
  }

  @ApiBearerAuth()
  @Get('tickets/:id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.support.get(user, id);
  }

  @ApiBearerAuth()
  @Post('tickets/:id/messages')
  reply(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ReplyDto) {
    return this.support.reply(user, id, dto.message);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SUPPORT_MANAGE)
  @Patch('tickets/:id/status')
  status(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: StatusDto) {
    return this.support.setStatus(user, id, dto.status);
  }
}

@Module({ controllers: [SupportController], providers: [SupportService] })
export class SupportModule {}
