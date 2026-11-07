import { Controller, Get, Module, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsIn, IsOptional } from 'class-validator';
import type { Response } from 'express';
import { PERMISSIONS } from '../../common/constants/rbac';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { AuditService } from '../audit-log/audit.service';
import { ReportsService, ReportType } from './reports.service';

class RangeQueryDto {
  @ApiPropertyOptional({ description: 'ISO date/time (default: 30 days ago)' }) @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional({ description: 'ISO date/time (default: now)' }) @IsOptional() @IsDateString() to?: string;
}
class ExportQueryDto extends RangeQueryDto {
  @ApiPropertyOptional({ enum: ['overview', 'movies', 'showtimes', 'payments', 'levels'] })
  @IsIn(['overview', 'movies', 'showtimes', 'payments', 'levels'])
  type!: ReportType;

  @ApiPropertyOptional({ enum: ['xlsx', 'pdf'] })
  @IsIn(['xlsx', 'pdf'])
  format!: 'xlsx' | 'pdf';
}

@ApiTags('reports')
@ApiBearerAuth()
@RequirePermissions(PERMISSIONS.REPORTS_VIEW)
@Controller('reports')
class ReportsController {
  constructor(
    private readonly reports: ReportsService,
    private readonly audit: AuditService,
  ) {}

  @Get('overview')
  @ApiOperation({ summary: 'Sales overview: revenue, tickets, refunds, occupancy' })
  overview(@Query() q: RangeQueryDto) {
    return this.reports.overview(ReportsService.range(q.from, q.to));
  }

  @Get('movies')
  @ApiOperation({ summary: 'Revenue by movie' })
  movies(@Query() q: RangeQueryDto) {
    return this.reports.byMovie(ReportsService.range(q.from, q.to));
  }

  @Get('best-selling')
  bestSelling(@Query() q: RangeQueryDto) {
    return this.reports.bestSelling(ReportsService.range(q.from, q.to));
  }

  @Get('showtimes')
  @ApiOperation({ summary: 'Revenue and occupancy by showtime' })
  showtimes(@Query() q: RangeQueryDto) {
    return this.reports.byShowtime(ReportsService.range(q.from, q.to));
  }

  @Get('payments')
  @ApiOperation({ summary: 'Successful vs failed payments' })
  payments(@Query() q: RangeQueryDto) {
    return this.reports.payments(ReportsService.range(q.from, q.to));
  }

  @Get('levels')
  @ApiOperation({ summary: 'Ground Floor vs Balcony performance' })
  levels(@Query() q: RangeQueryDto) {
    return this.reports.levels(ReportsService.range(q.from, q.to));
  }

  @Get('export')
  @ApiOperation({ summary: 'Export a report as Excel (.xlsx) or PDF' })
  async export(@Query() q: ExportQueryDto, @Res() res: Response) {
    const range = ReportsService.range(q.from, q.to);
    const file = await this.reports.export(q.type, q.format, range);
    this.audit.recordAsync({ action: 'report.export', entity: 'Report', entityId: q.type, newValues: { format: q.format, ...range } });
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(file.buffer);
  }
}

@Module({ controllers: [ReportsController], providers: [ReportsService] })
export class ReportsModule {}
