import { Body, Controller, Get, HttpCode, Module, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { StaffOnly, SuperAdminOnly } from '../../common/decorators/auth.decorators';
import { CreateStaffDto, SetStaffPasswordDto, UpdateStaffDto } from './admin.dto';
import { AdminService } from './admin.service';

@ApiTags('admin')
@ApiBearerAuth()
@Controller('admin')
class AdminController {
  constructor(private readonly admin: AdminService) {}

  @StaffOnly()
  @Get('dashboard')
  @ApiOperation({ summary: 'Operational overview for the admin dashboard' })
  dashboard() {
    return this.admin.dashboard();
  }

  @SuperAdminOnly()
  @Get('staff')
  @ApiOperation({ summary: 'List staff accounts (Super Admin)' })
  list() {
    return this.admin.listStaff();
  }

  @SuperAdminOnly()
  @Post('staff')
  @ApiOperation({ summary: 'Create a staff account (STAFF_SCANNER) with a password set by the Super Admin' })
  create(@Body() dto: CreateStaffDto) {
    return this.admin.createStaff(dto);
  }

  @SuperAdminOnly()
  @Patch('staff/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateStaffDto) {
    return this.admin.updateStaff(id, dto);
  }

  @SuperAdminOnly()
  @HttpCode(200)
  @Post('staff/:id/password')
  @ApiOperation({ summary: 'Manually set a staff password (revokes their sessions)' })
  setPassword(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SetStaffPasswordDto) {
    return this.admin.setPassword(id, dto.password);
  }
}

@Module({ controllers: [AdminController], providers: [AdminService] })
export class AdminModule {}
