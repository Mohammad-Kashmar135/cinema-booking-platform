import { Body, Controller, Get, HttpCode, Module, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { ScanResult } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEnum, IsISO8601, IsOptional, IsString, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { PERMISSIONS } from '../../common/constants/rbac';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { CurrentUser, MaintenanceExempt, RequirePermissions } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import { ScannerService } from './scanner.service';

const DEVICE = /^[A-Za-z0-9_.:-]{4,80}$/;

class ScanDto {
  @ApiProperty({ description: 'Raw QR content (CBT1:<token>)' }) @IsString() @Length(10, 200) payload!: string;
  @ApiProperty({ description: 'Stable per-device identifier' }) @Matches(DEVICE) deviceId!: string;
  @ApiPropertyOptional({ description: 'Client-generated id for idempotent retries' }) @IsOptional() @Matches(DEVICE) clientScanId?: string;
}
class OfflineScanDto {
  @ApiProperty() @Matches(DEVICE) clientScanId!: string;
  @ApiProperty() @IsString() @Length(10, 200) payload!: string;
  @ApiProperty() @IsISO8601() scannedAt!: string;
}
class SyncDto {
  @ApiProperty() @Matches(DEVICE) deviceId!: string;
  @ApiProperty({ type: [OfflineScanDto] }) @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => OfflineScanDto) scans!: OfflineScanDto[];
}
class ScanLogQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: ScanResult }) @IsOptional() @IsEnum(ScanResult) result?: ScanResult;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) deviceId?: string;
}

@ApiTags('scanner')
@ApiBearerAuth()
@MaintenanceExempt()
@RequirePermissions(PERMISSIONS.TICKETS_SCAN)
@Controller('scanner')
class ScannerController {
  constructor(private readonly scanner: ScannerService) {}

  @HttpCode(200)
  @Post('scan')
  @ApiOperation({ summary: 'Validate a ticket QR and mark it used (duplicate scans are rejected)' })
  scan(@CurrentUser() user: AuthUser, @Body() dto: ScanDto) {
    return this.scanner.scan(user, dto.payload, dto.deviceId, dto.clientScanId);
  }

  @HttpCode(200)
  @Post('sync')
  @ApiOperation({ summary: 'Synchronise the offline scan queue with conflict detection' })
  sync(@CurrentUser() user: AuthUser, @Body() dto: SyncDto) {
    return this.scanner.sync(user, dto.deviceId, dto.scans);
  }

  @Get('manifest')
  @ApiOperation({ summary: 'Hashed ticket manifest (showtimes in the next 24h) for offline validation' })
  manifest() {
    return this.scanner.manifest();
  }

  @Get('logs')
  @ApiOperation({ summary: 'Scan audit log (own scans; all scans with bookings.view)' })
  logs(@CurrentUser() user: AuthUser, @Query() q: ScanLogQueryDto) {
    return this.scanner.logs(user, q);
  }
}

@Module({ controllers: [ScannerController], providers: [ScannerService] })
export class ScannerModule {}
