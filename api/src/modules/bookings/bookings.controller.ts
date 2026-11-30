import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { PERMISSIONS } from '../../common/constants/rbac';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { CurrentUser, OptionalAuth, RequirePermissions } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import {
  BestSeatsQueryDto,
  BookingQueryDto,
  BoxOfficeBookingDto,
  CancelBookingDto,
  CancelShowtimeDto,
  CheckoutDto,
  ConfirmCashDto,
  CorrectBookingDto,
  MoveSeatDto,
  SeatSelectionDto,
} from './bookings.dto';
import { BookingsService } from './bookings.service';

@ApiTags('bookings')
@ApiBearerAuth()
@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @OptionalAuth()
  @HttpCode(200)
  @Post('quote')
  @ApiOperation({ summary: 'Price breakdown (seat prices, best single discount, fees, tax, total) without holding seats' })
  quote(@Body() dto: SeatSelectionDto, @CurrentUser() user?: AuthUser) {
    return this.bookings.quote(dto, user?.id ?? null);
  }

  @OptionalAuth()
  @Get('best-seats/:showtimeId')
  @ApiOperation({ summary: '"Best available seats" suggestion' })
  best(@Param('showtimeId', ParseUUIDPipe) showtimeId: string, @Query() q: BestSeatsQueryDto) {
    return this.bookings.bestSeats(showtimeId, q.count, q.level);
  }

  @Post()
  @ApiOperation({ summary: 'Proceed to payment: atomically hold the seats and start the hold timer' })
  hold(@CurrentUser() user: AuthUser, @Body() dto: SeatSelectionDto) {
    return this.bookings.createHold(user, dto);
  }

  @Get('my')
  @ApiOperation({ summary: 'My bookings' })
  mine(@CurrentUser() user: AuthUser, @Query() q: PaginationQueryDto) {
    return this.bookings.myBookings(user, q);
  }

  @RequirePermissions(PERMISSIONS.BOOKINGS_VIEW)
  @Get()
  @ApiOperation({ summary: 'Search bookings by number, customer name, email or phone' })
  search(@Query() q: BookingQueryDto) {
    return this.bookings.search(q);
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.getForUser(user, id);
  }

  @Delete(':id/hold')
  @ApiOperation({ summary: 'Abandon an unpaid hold (releases the seats)' })
  release(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.releaseHold(user, id);
  }

  @HttpCode(200)
  @Post(':id/checkout')
  @ApiOperation({ summary: 'Start a Sham Cash payment (the only self-service checkout method)' })
  checkout(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CheckoutDto) {
    return this.bookings.checkout(user, id, dto.method);
  }

  @HttpCode(200)
  @Post(':id/payments/:paymentId/verify')
  @ApiOperation({ summary: 'Backend verification with the provider; tickets are issued only on success' })
  verify(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Param('paymentId', ParseUUIDPipe) paymentId: string) {
    return this.bookings.verifyPayment(user, id, paymentId);
  }

  @RequirePermissions(PERMISSIONS.BOOKINGS_CANCEL)
  @HttpCode(200)
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Box-office cancellation by authorised staff (customers cannot cancel online)' })
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelBookingDto) {
    return this.bookings.cancelBooking(user, id, dto, user.isSuperAdmin ? 'ADMIN' : 'BOX_OFFICE');
  }

  @RequirePermissions(PERMISSIONS.BOOKINGS_MANAGE)
  @Patch(':id/correction')
  @ApiOperation({ summary: 'Correct customer details (reason mandatory, audited)' })
  correct(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CorrectBookingDto) {
    return this.bookings.correct(user, id, dto);
  }

  @RequirePermissions(PERMISSIONS.BOOKINGS_MANAGE)
  @HttpCode(200)
  @Post(':id/move-seat')
  @ApiOperation({ summary: 'Move a sold seat to another available seat (reason mandatory, audited)' })
  moveSeat(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: MoveSeatDto) {
    return this.bookings.moveSeat(user, id, dto);
  }

  @RequirePermissions(PERMISSIONS.BOOKINGS_MANAGE)
  @HttpCode(200)
  @Post(':id/resend-tickets')
  resend(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.bookings.resendTickets(user, id);
  }
}

@ApiTags('box-office')
@ApiBearerAuth()
@Controller('box-office')
export class BoxOfficeController {
  constructor(private readonly bookings: BookingsService) {}

  @RequirePermissions(PERMISSIONS.BOX_OFFICE_SELL)
  @Post('bookings')
  @ApiOperation({ summary: 'Walk-in sale (customer name + phone required, email optional; Cash or Sham Cash sells immediately, PAY_AT_CINEMA reserves for the customer to pay minutes later)' })
  sell(@CurrentUser() user: AuthUser, @Body() dto: BoxOfficeBookingDto) {
    return this.bookings.boxOfficeSale(user, dto);
  }

  @RequirePermissions(PERMISSIONS.BOX_OFFICE_SELL)
  @Get('awaiting-payment')
  @ApiOperation({ summary: 'Online reservations waiting for the customer to pay at the cinema' })
  awaiting() {
    return this.bookings.awaitingPayment();
  }

  @RequirePermissions(PERMISSIONS.BOX_OFFICE_SELL)
  @HttpCode(200)
  @Post('bookings/:id/confirm-cash')
  @ApiOperation({ summary: 'Collect payment for a pay-at-the-cinema reservation and issue the tickets' })
  confirmCash(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: ConfirmCashDto) {
    return this.bookings.confirmCash(user, id, dto);
  }

  @RequirePermissions(PERMISSIONS.BOX_OFFICE_SELL)
  @HttpCode(200)
  @Post('quote')
  quote(@Body() dto: SeatSelectionDto) {
    return this.bookings.quote(dto, null);
  }
}

@ApiTags('showtimes')
@ApiBearerAuth()
@Controller('showtimes')
export class ShowtimeCancellationController {
  constructor(private readonly bookings: BookingsService) {}

  @RequirePermissions(PERMISSIONS.SHOWTIMES_CANCEL)
  @HttpCode(200)
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a showtime: full refund or wallet credit for every booking' })
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelShowtimeDto) {
    return this.bookings.cancelShowtime(user, id, dto);
  }
}
