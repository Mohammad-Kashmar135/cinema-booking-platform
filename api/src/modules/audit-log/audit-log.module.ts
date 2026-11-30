import { Controller, Get, Global, Module, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '../../common/constants/rbac';
import { RequirePermissions } from '../../common/decorators/auth.decorators';
import { AuditQueryDto } from './audit.dto';
import { AuditService } from './audit.service';

/** Read-only API: there are deliberately no update or delete endpoints for audit logs. */
@ApiTags('audit-log')
@ApiBearerAuth()
@Controller('audit-logs')
class AuditLogController {
  constructor(private readonly audit: AuditService) {}

  @RequirePermissions(PERMISSIONS.AUDIT_VIEW)
  @Get()
  @ApiOperation({ summary: 'Search the immutable audit trail' })
  list(@Query() q: AuditQueryDto) {
    return this.audit.list(q);
  }
}

@Global()
@Module({ controllers: [AuditLogController], providers: [AuditService], exports: [AuditService] })
export class AuditLogModule {}
