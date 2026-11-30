import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '../../common/constants/rbac';
import { Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { PricingAdminService } from './pricing-admin.service';
import {
  AdminShowtimeQueryDto,
  CreateFormatDto,
  CreatePriceRuleDto,
  CreateShowtimeDto,
  PriceRuleQueryDto,
  ShowtimeQueryDto,
  UpdateFormatDto,
  UpdatePriceRuleDto,
  UpdateShowtimeDto,
} from './showtimes.dto';
import { ShowtimesService } from './showtimes.service';

@ApiTags('showtimes')
@Controller('showtimes')
export class ShowtimesController {
  constructor(
    private readonly showtimes: ShowtimesService,
    private readonly pricing: PricingAdminService,
  ) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Upcoming showtimes (filter by movie and cinema-local date range)' })
  list(@Query() q: ShowtimeQueryDto) {
    return this.showtimes.listPublic(q);
  }

  // Static routes are declared before ':id' routes.
  @Public()
  @Get('formats')
  @ApiOperation({ summary: 'Active screening formats' })
  formats() {
    return this.pricing.listFormats();
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  @Get('formats/all')
  allFormats() {
    return this.pricing.listFormats(true);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  @Post('formats')
  @ApiOperation({ summary: 'Add a screening format (e.g. 3D, IMAX, VIP) with its base price' })
  createFormat(@Body() dto: CreateFormatDto) {
    return this.pricing.createFormat(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  @Patch('formats/:id')
  updateFormat(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateFormatDto) {
    return this.pricing.updateFormat(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  @Get('price-rules')
  rules(@Query() q: PriceRuleQueryDto) {
    return this.pricing.listRules(q);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  @Post('price-rules')
  @ApiOperation({ summary: 'Create a format/movie/showtime price, optionally per level (balcony) or row/section' })
  createRule(@Body() dto: CreatePriceRuleDto) {
    return this.pricing.createRule(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  @Patch('price-rules/:id')
  updateRule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdatePriceRuleDto) {
    return this.pricing.updateRule(id, dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PRICING_MANAGE)
  @Delete('price-rules/:id')
  deleteRule(@Param('id', ParseUUIDPipe) id: string) {
    return this.pricing.deleteRule(id);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SHOWTIMES_MANAGE)
  @Get('admin/list')
  adminList(@Query() q: AdminShowtimeQueryDto) {
    return this.showtimes.listAdmin(q);
  }

  @Public()
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.showtimes.get(id);
  }

  @Public()
  @Get(':id/seats')
  @ApiOperation({ summary: 'Seat map with Available / Held / Sold / Blocked states and prices' })
  seats(@Param('id', ParseUUIDPipe) id: string) {
    return this.showtimes.seatMap(id);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SHOWTIMES_MANAGE)
  @Post()
  @ApiOperation({ summary: 'Create a showtime; end time = start + movie duration, overlap-protected incl. cleaning buffer' })
  create(@Body() dto: CreateShowtimeDto) {
    return this.showtimes.create(dto);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.SHOWTIMES_MANAGE)
  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateShowtimeDto) {
    return this.showtimes.update(id, dto);
  }
}
