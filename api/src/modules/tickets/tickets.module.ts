import { Controller, Get, Module, Param, ParseUUIDPipe, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/auth.decorators';
import type { AuthUser } from '../../common/types/auth-user';
import { TicketsService } from './tickets.service';

@ApiTags('tickets')
@ApiBearerAuth()
@Controller('tickets')
class TicketsController {
  constructor(private readonly tickets: TicketsService) {}

  @Get('my')
  @ApiQuery({ name: 'scope', enum: ['upcoming', 'past'], required: false })
  @ApiOperation({ summary: 'My tickets (each seat has its own QR code)' })
  mine(@CurrentUser() user: AuthUser, @Query('scope') scope?: string) {
    return this.tickets.myTickets(user.id, scope === 'past' ? 'past' : 'upcoming');
  }

  @Get('booking/:bookingId')
  forBooking(@Param('bookingId', ParseUUIDPipe) bookingId: string, @CurrentUser() user: AuthUser) {
    return this.tickets.forBooking(bookingId, user);
  }

  @Get('booking/:bookingId/pdf')
  @ApiOperation({ summary: 'Download printable PDF tickets' })
  async pdf(@Param('bookingId', ParseUUIDPipe) bookingId: string, @CurrentUser() user: AuthUser, @Res() res: Response) {
    const { filename, buffer } = await this.tickets.pdfForUser(bookingId, user);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(buffer);
  }
}

@Module({ controllers: [TicketsController], providers: [TicketsService], exports: [TicketsService] })
export class TicketsModule {}
