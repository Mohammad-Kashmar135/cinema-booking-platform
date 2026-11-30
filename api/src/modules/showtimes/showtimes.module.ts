import { Module } from '@nestjs/common';
import { PricingAdminService } from './pricing-admin.service';
import { ShowtimesController } from './showtimes.controller';
import { ShowtimesService } from './showtimes.service';

@Module({ controllers: [ShowtimesController], providers: [ShowtimesService, PricingAdminService], exports: [ShowtimesService] })
export class ShowtimesModule {}
