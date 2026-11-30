import { Body, Controller, Delete, Get, Module, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '../../common/constants/rbac';
import { CurrentUser, Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import { BlockSeatsDto, CreateHallDto, SeatActiveDto, UpdateHallDto } from './halls.dto';
import { HallsService } from './halls.service';

@ApiTags('halls')
@Controller('halls')
class HallsController {
  constructor(private readonly halls: HallsService) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Active halls with levels and sections' })
  list() {
    return this.halls.list();
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.HALLS_MANAGE)
  @Get('admin/all')
  listAll() {
    return this.halls.list(true);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.HALLS_MANAGE)
  @Get('seat-blocks')
  @ApiQuery({ name: 'showtimeId', required: false })
  blocks(@Query('showtimeId') showtimeId?: string) {
    return this.halls.listBlocks(showtimeId);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.HALLS_MANAGE)
  @Post('seat-blocks')
  @ApiOperation({ summary: 'Block seats for one showtime, or for all showtimes when explicitly requested' })
  block(@Body() dto: BlockSeatsDto, @CurrentUser() user: AuthUser) {
    return this.halls.blockSeats(dto, user.id);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.HALLS_MANAGE)
  @Delete('seat-blocks/:id')
  unblock(@Param('id', ParseUUIDPipe) id: string) {
    return this.halls.unblock(id);
  }

  @Public()
  @Get(':id/layout')
  @ApiOperation({ summary: 'Seat map: levels → rows/sections → seats' })
  layout(@Param('id', ParseUUIDPipe) id: string) {
    return this.halls.layout(id);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.HALLS_MANAGE)
  @Post()
  @ApiOperation({ summary: 'Create an additional hall with its seat layout' })
  create(@Body() dto: CreateHallDto) {
    return this.halls.createHall(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.HALLS_MANAGE)
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateHallDto) {
    return this.halls.updateHall(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.HALLS_MANAGE)
  @Patch(':id/seats/:seatId')
  @ApiOperation({ summary: 'Activate/deactivate a physical seat' })
  seatActive(@Param('id', ParseUUIDPipe) id: string, @Param('seatId', ParseUUIDPipe) seatId: string, @Body() dto: SeatActiveDto) {
    return this.halls.setSeatActive(id, seatId, dto.isActive);
  }
}

@Module({ controllers: [HallsController], providers: [HallsService], exports: [HallsService] })
export class HallsModule {}
