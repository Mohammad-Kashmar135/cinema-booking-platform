import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { Equals } from 'class-validator';
import type { Response } from 'express';
import { PERMISSIONS } from '../../common/constants/rbac';
import { CurrentUser, MaintenanceExempt, RequirePermissions } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import { BackupsService } from './backups.service';

class RestoreDto {
  @ApiProperty({ description: 'Type RESTORE to confirm' }) @Equals('RESTORE') confirm!: string;
}

@ApiTags('backups')
@ApiBearerAuth()
@MaintenanceExempt()
@Controller('backups')
class BackupsController {
  constructor(private readonly backups: BackupsService) {}

  @RequirePermissions(PERMISSIONS.BACKUPS_MANAGE)
  @Get()
  list() {
    return this.backups.list();
  }

  @RequirePermissions(PERMISSIONS.BACKUPS_MANAGE)
  @Post()
  @ApiOperation({ summary: 'Create an encrypted manual backup (retention policy applied afterwards)' })
  create(@CurrentUser() user: AuthUser) {
    return this.backups.create(user.id);
  }

  @RequirePermissions(PERMISSIONS.BACKUPS_MANAGE)
  @Get(':id/download')
  @ApiOperation({ summary: 'Download the encrypted backup file for off-site storage' })
  async download(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    const { path, filename } = await this.backups.filePath(id);
    res.download(path, filename);
  }

  @RequirePermissions(PERMISSIONS.BACKUPS_RESTORE)
  @HttpCode(200)
  @Post(':id/restore')
  @ApiOperation({ summary: 'Restore (pre-restore safety backup + verification). Body: {"confirm":"RESTORE"}' })
  restore(@Param('id', ParseUUIDPipe) id: string, @Body() _dto: RestoreDto, @CurrentUser() user: AuthUser) {
    return this.backups.restore(id, user.id);
  }

  @RequirePermissions(PERMISSIONS.BACKUPS_MANAGE)
  @Get('verify/current')
  @ApiOperation({ summary: 'Run the database verification checks' })
  verify() {
    return this.backups.verify();
  }
}

@Module({ controllers: [BackupsController], providers: [BackupsService] })
export class BackupsModule {}
