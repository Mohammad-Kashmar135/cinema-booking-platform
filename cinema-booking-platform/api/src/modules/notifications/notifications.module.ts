import { Body, Controller, Delete, Get, Global, HttpCode, Module, Param, ParseEnumPipe, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { ArrayUnique, IsArray, IsBoolean, IsEmail, IsEnum, IsIn, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { CurrentUser, SuperAdminOnly } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import { DEFAULT_TEMPLATES } from './notification.defaults';
import { NotificationsService } from './notifications.service';

type TemplatedType = keyof typeof DEFAULT_TEMPLATES;
const TEMPLATED = Object.fromEntries(Object.keys(DEFAULT_TEMPLATES).map((k) => [k, k])) as Record<string, TemplatedType>;
const CHANNELS = { EMAIL: 'EMAIL', IN_APP: 'IN_APP' } as const;

class SeatAlertDto {
  @ApiProperty() @IsUUID() showtimeId!: string;
}
class UpdateTemplateDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) subjectEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(300) subjectAr?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) bodyEn?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) bodyAr?: string;
}
class UpdateConfigDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() enabled?: boolean;
  @ApiPropertyOptional({ enum: NotificationChannel, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsEnum(NotificationChannel, { each: true })
  channels?: NotificationChannel[];
}
class PreviewDto {
  @ApiProperty({ enum: ['ar', 'en'] }) @IsIn(['ar', 'en']) lang!: 'ar' | 'en';
  @ApiProperty({ enum: ['EMAIL', 'IN_APP'] }) @IsIn(['EMAIL', 'IN_APP']) channel!: 'EMAIL' | 'IN_APP';
  @ApiPropertyOptional({ description: 'Unsaved draft subject' }) @IsOptional() @IsString() @MaxLength(300) subject?: string;
  @ApiPropertyOptional({ description: 'Unsaved draft body' }) @IsOptional() @IsString() @MaxLength(5000) body?: string;
}
class SendTestDto {
  @ApiProperty({ enum: ['ar', 'en'] }) @IsIn(['ar', 'en']) lang!: 'ar' | 'en';
  @ApiProperty() @IsEmail() to!: string;
}
class DeliveryQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: NotificationType }) @IsOptional() @IsEnum(NotificationType) type?: NotificationType;
  @ApiPropertyOptional({ enum: ['SENT', 'FAILED', 'SKIPPED'] }) @IsOptional() @IsIn(['SENT', 'FAILED', 'SKIPPED']) status?: 'SENT' | 'FAILED' | 'SKIPPED';
}

@ApiTags('notifications')
@ApiBearerAuth()
@Controller('notifications')
class NotificationsController {
  constructor(private readonly notifications: NotificationsService) {}

  @Get()
  @ApiOperation({ summary: 'My in-app notifications (retained until deleted)' })
  inbox(@CurrentUser() user: AuthUser, @Query() q: PaginationQueryDto) {
    return this.notifications.inbox(user.id, q);
  }

  @HttpCode(200)
  @Post('read-all')
  readAll(@CurrentUser() user: AuthUser) {
    return this.notifications.markAllRead(user.id);
  }

  @HttpCode(200)
  @Post(':id/read')
  read(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.markRead(user.id, id);
  }

  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.notifications.remove(user.id, id);
  }

  @Post('seat-alerts')
  @ApiOperation({ summary: 'Get notified when seats become available for a showtime' })
  subscribe(@CurrentUser() user: AuthUser, @Body() dto: SeatAlertDto) {
    return this.notifications.subscribeSeatAlert(user.id, dto.showtimeId);
  }

  @Delete('seat-alerts/:showtimeId')
  unsubscribe(@CurrentUser() user: AuthUser, @Param('showtimeId', ParseUUIDPipe) showtimeId: string) {
    return this.notifications.unsubscribeSeatAlert(user.id, showtimeId);
  }

  // ───────── Super Admin ─────────

  @SuperAdminOnly()
  @Get('admin/templates')
  @ApiOperation({ summary: 'Templates, per-type channel configuration and template variables' })
  templates() {
    return this.notifications.listTemplates();
  }

  @SuperAdminOnly()
  @Put('admin/templates/:type/:channel')
  updateTemplate(
    @Param('type', new ParseEnumPipe(TEMPLATED)) type: TemplatedType,
    @Param('channel', new ParseEnumPipe(CHANNELS)) channel: 'EMAIL' | 'IN_APP',
    @Body() dto: UpdateTemplateDto,
  ) {
    return this.notifications.updateTemplate(type, channel, dto);
  }

  @SuperAdminOnly()
  @HttpCode(200)
  @Post('admin/templates/restore')
  restoreAll() {
    return this.notifications.restoreDefaults();
  }

  @SuperAdminOnly()
  @HttpCode(200)
  @Post('admin/templates/:type/restore')
  restore(@Param('type', new ParseEnumPipe(TEMPLATED)) type: TemplatedType) {
    return this.notifications.restoreDefaults(type);
  }

  @SuperAdminOnly()
  @HttpCode(200)
  @Post('admin/templates/:type/preview')
  preview(@Param('type', new ParseEnumPipe(TEMPLATED)) type: TemplatedType, @Body() dto: PreviewDto) {
    return this.notifications.preview(type, dto.channel, dto.lang, { subject: dto.subject, body: dto.body });
  }

  @SuperAdminOnly()
  @HttpCode(200)
  @Post('admin/templates/:type/test')
  @ApiOperation({ summary: 'Send a test email rendered with sample variables' })
  sendTest(@Param('type', new ParseEnumPipe(TEMPLATED)) type: TemplatedType, @Body() dto: SendTestDto) {
    return this.notifications.sendTest(type, dto.lang, dto.to);
  }

  @SuperAdminOnly()
  @Patch('admin/types/:type')
  @ApiOperation({ summary: 'Enable/disable a notification type and choose its channels' })
  updateConfig(@Param('type', new ParseEnumPipe(NotificationType)) type: NotificationType, @Body() dto: UpdateConfigDto) {
    return this.notifications.updateConfig(type, dto);
  }

  @SuperAdminOnly()
  @Get('admin/deliveries')
  @ApiOperation({ summary: 'Delivery logs' })
  deliveries(@Query() q: DeliveryQueryDto) {
    return this.notifications.deliveries(q);
  }
}

@Global()
@Module({ controllers: [NotificationsController], providers: [NotificationsService], exports: [NotificationsService] })
export class NotificationsModule {}
