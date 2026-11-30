import { Module } from '@nestjs/common';
import { DiscountsModule } from '../discounts/discounts.module';
import { PaymentsModule } from '../payments/payments.module';
import { PromoCodesModule } from '../promo-codes/promo-codes.module';
import { ShowtimesModule } from '../showtimes/showtimes.module';
import { TicketsModule } from '../tickets/tickets.module';
import { WalletModule } from '../wallet/wallet.module';
import { BookingsController, BoxOfficeController, ShowtimeCancellationController } from './bookings.controller';
import { BookingsService } from './bookings.service';

@Module({
  imports: [ShowtimesModule, DiscountsModule, PromoCodesModule, PaymentsModule, WalletModule, TicketsModule],
  controllers: [BookingsController, BoxOfficeController, ShowtimeCancellationController],
  providers: [BookingsService],
  exports: [BookingsService],
})
export class BookingsModule {}
