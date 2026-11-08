import { Body, Controller, Get, Param, ParseEnumPipe, Patch, UploadedFile, UseInterceptors, Post } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { CurrentUser, MaintenanceExempt, Public, SuperAdminOnly } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { MailService } from '../../infrastructure/messaging/mail.service';
import { SmsService } from '../../infrastructure/messaging/sms.service';
import { StorageService } from '../../infrastructure/storage/storage.service';
import { DEFAULT_SETTINGS, SettingsGroup } from './settings.defaults';
import { SettingsService } from './settings.service';

const GROUPS = Object.fromEntries(Object.keys(DEFAULT_SETTINGS).map((k) => [k, k])) as Record<SettingsGroup, SettingsGroup>;

class UpdateSettingsDto {
  @IsObject()
  value!: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}

class TestEmailDto {
  @IsOptional() @IsString() @MaxLength(254) to?: string;
}

class TestSmsDto {
  @Matches(/^\+?\d{8,15}$/, { message: 'must be an international phone number' }) to!: string;
}

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
    private readonly mail: MailService,
    private readonly sms: SmsService,
  ) {}

  @Public()
  @MaintenanceExempt()
  @Get('public')
  @ApiOperation({ summary: 'Public cinema identity, currency, fees and booking limits' })
  getPublic() {
    return this.settings.getPublic();
  }

  @SuperAdminOnly()
  @ApiBearerAuth()
  @Get()
  @ApiOperation({ summary: 'All platform settings (Super Admin); secret fields (SMTP password, SMS tokens) are masked' })
  getAll() {
    return this.settings.getAllMasked();
  }

  @SuperAdminOnly()
  @ApiBearerAuth()
  @Patch(':group')
  @ApiOperation({ summary: 'Update one settings group (Super Admin)' })
  update(
    @Param('group', new ParseEnumPipe(GROUPS)) group: SettingsGroup,
    @Body() dto: UpdateSettingsDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.settings.update(group, dto.value as never, user.id, dto.reason);
  }

  @SuperAdminOnly()
  @ApiBearerAuth()
  @Post('logo')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', properties: { file: { type: 'string', format: 'binary' } } } })
  async uploadLogo(@UploadedFile() file: Express.Multer.File, @CurrentUser() user: AuthUser) {
    const stored = await this.storage.storeUpload('branding', file, ['image']);
    await this.settings.update('cinema', { logoUrl: stored.url }, user.id, 'Logo uploaded');
    return { logoUrl: stored.url };
  }

  @SuperAdminOnly()
  @ApiBearerAuth()
  @Get('communications/status')
  @ApiOperation({ summary: 'Whether SMTP is configured and a live connection check (✅/❌)' })
  async mailStatus() {
    return this.mail.verifyConnection();
  }

  @SuperAdminOnly()
  @ApiBearerAuth()
  @Post('communications/test-email')
  @ApiOperation({ summary: 'Send a test email with the current SMTP settings' })
  async testEmail(@Body() dto: TestEmailDto, @CurrentUser() user: AuthUser) {
    const to = dto.to || user.email;
    if (!to) throw AppError.badRequest('TEST_EMAIL_NO_RECIPIENT', 'Provide "to" — your account has no email on file');
    return this.mail.sendTest(to);
  }

  @SuperAdminOnly()
  @ApiBearerAuth()
  @Get('sms-gateway/status')
  @ApiOperation({ summary: 'Whether an SMS gateway is configured (✅/❌)' })
  async smsStatus() {
    return this.sms.verifyConnection();
  }

  @SuperAdminOnly()
  @ApiBearerAuth()
  @Post('sms-gateway/test-sms')
  @ApiOperation({ summary: 'Send a test SMS with the current gateway settings' })
  async testSms(@Body() dto: TestSmsDto) {
    return this.sms.sendTest(dto.to);
  }
}
