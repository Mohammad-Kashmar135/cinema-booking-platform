import { Controller, Get, Injectable, Module } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { StaffOnly } from '../../common/decorators/auth.decorators';
import { PrismaService } from '../../prisma/prisma.service';

@Injectable()
export class PermissionsService {
  constructor(private readonly prisma: PrismaService) {}

  catalogue() {
    return this.prisma.permission.findMany({ orderBy: [{ group: 'asc' }, { code: 'asc' }] });
  }
}

@ApiTags('permissions')
@ApiBearerAuth()
@Controller('permissions')
class PermissionsController {
  constructor(private readonly permissions: PermissionsService) {}

  @StaffOnly()
  @Get()
  @ApiOperation({ summary: 'Permission catalogue (codes with Arabic/English descriptions)' })
  list() {
    return this.permissions.catalogue();
  }
}

@Module({ controllers: [PermissionsController], providers: [PermissionsService], exports: [PermissionsService] })
export class PermissionsModule {}
