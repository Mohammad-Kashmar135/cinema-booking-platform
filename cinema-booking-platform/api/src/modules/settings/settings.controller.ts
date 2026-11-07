import { Body, Controller, Get, Param, ParseEnumPipe, Patch, UploadedFile, UseInterceptors, Post } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsObject, IsOptional, IsString, MaxLength } from 'class-validator';
import { CurrentUser, MaintenanceExempt, Public, SuperAdminOnly } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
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

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly storage: StorageService,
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
  @ApiOperation({ summary: 'All platform settings (Super Admin)' })
  getAll() {
    return this.settings.getAll();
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
}
