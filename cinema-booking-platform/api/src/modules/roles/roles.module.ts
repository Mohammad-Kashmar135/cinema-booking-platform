import { Body, Controller, Get, Injectable, Module, Param, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiTags } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsString } from 'class-validator';
import { ROLES } from '../../common/constants/rbac';
import { SuperAdminOnly } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';

class SetRolePermissionsDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  permissions!: string[];
}

/** Only the staff roles carry editable default permissions; Super Admin is implicit-all, Admin is per-user. */
const EDITABLE_ROLES = [ROLES.STAFF_SCANNER, ROLES.STAFF_CLERK] as string[];

@Injectable()
export class RolesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  list() {
    return this.prisma.role.findMany({
      orderBy: { code: 'asc' },
      include: { permissions: { include: { permission: { select: { code: true } } } }, _count: { select: { users: true } } },
    });
  }

  async setPermissions(code: string, permissions: string[]) {
    if (!EDITABLE_ROLES.includes(code)) throw AppError.badRequest('ROLE_NOT_EDITABLE', 'Only staff role defaults can be edited');
    const role = await this.prisma.role.findUnique({ where: { code }, include: { permissions: { include: { permission: true } } } });
    if (!role) throw AppError.notFound('ROLE_NOT_FOUND', 'Role not found');
    const found = await this.prisma.permission.findMany({ where: { code: { in: permissions } } });
    if (found.length !== permissions.length) throw AppError.badRequest('UNKNOWN_PERMISSION', 'Unknown permission code');
    await this.prisma.tx(async (tx) => {
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await tx.rolePermission.createMany({ data: found.map((p) => ({ roleId: role.id, permissionId: p.id })) });
      await this.audit.record(
        {
          action: 'role.set_permissions',
          entity: 'Role',
          entityId: code,
          oldValues: role.permissions.map((p) => p.permission.code),
          newValues: permissions,
        },
        tx,
      );
    });
    return this.list();
  }
}

@ApiTags('roles')
@ApiBearerAuth()
@SuperAdminOnly()
@Controller('roles')
class RolesController {
  constructor(private readonly roles: RolesService) {}

  @Get()
  @ApiOperation({ summary: 'List roles with their default permissions (Super Admin)' })
  list() {
    return this.roles.list();
  }

  @Put(':code/permissions')
  @ApiOperation({ summary: 'Set default permissions of a staff role (Super Admin)' })
  set(@Param('code') code: string, @Body() dto: SetRolePermissionsDto) {
    return this.roles.setPermissions(code, dto.permissions);
  }
}

@Module({ controllers: [RolesController], providers: [RolesService], exports: [RolesService] })
export class RolesModule {}
