import { Controller, Get, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { ScheduleModule } from '@nestjs/schedule';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { requestContextMiddleware } from './common/context/request-context';
import { MaintenanceExempt, Public } from './common/decorators/auth.decorators';
import { AppConfigModule } from './config/config.module';
import { loadConfig } from './config/configuration';
import { MessagingModule } from './infrastructure/messaging/messaging.module';
import { StorageModule } from './infrastructure/storage/storage.module';
import { AdminModule } from './modules/admin/admin.module';
import { AuditLogModule } from './modules/audit-log/audit-log.module';
import { AuthModule } from './modules/auth/auth.module';
import { JwtAuthGuard, PermissionsGuard } from './modules/auth/guards';
import { BackupsModule } from './modules/backups/backups.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { DiscountsModule } from './modules/discounts/discounts.module';
import { GenresModule } from './modules/genres/genres.module';
import { HallsModule } from './modules/halls/halls.module';
import { HomepageModule } from './modules/homepage/homepage.module';
import { MaintenanceGuard, MaintenanceModule } from './modules/maintenance/maintenance.module';
import { MoviesModule } from './modules/movies/movies.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { PermissionsModule } from './modules/permissions/permissions.module';
import { PromoCodesModule } from './modules/promo-codes/promo-codes.module';
import { ReportsModule } from './modules/reports/reports.module';
import { RolesModule } from './modules/roles/roles.module';
import { ScannerModule } from './modules/scanner/scanner.module';
import { SettingsModule } from './modules/settings/settings.module';
import { ShowtimesModule } from './modules/showtimes/showtimes.module';
import { SupportModule } from './modules/support/support.module';
import { TicketsModule } from './modules/tickets/tickets.module';
import { UsersModule } from './modules/users/users.module';
import { WalletModule } from './modules/wallet/wallet.module';
import { PrismaModule } from './prisma/prisma.module';
import { PrismaService } from './prisma/prisma.service';

@ApiTags('health')
@Controller('health')
class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Public()
  @MaintenanceExempt()
  @Get()
  @ApiOperation({ summary: 'Liveness + database connectivity' })
  async health() {
    await this.prisma.$queryRaw`SELECT 1`;
    return { status: 'ok', time: new Date().toISOString() };
  }
}

const cfg = loadConfig();

@Module({
  imports: [
    AppConfigModule,
    PrismaModule,
    ScheduleModule.forRoot(),
    ThrottlerModule.forRoot({ throttlers: [{ name: 'default', ttl: cfg.throttle.ttlMs, limit: cfg.throttle.limit }] }),
    StorageModule,
    MessagingModule,
    // Platform
    AuditLogModule,
    SettingsModule,
    NotificationsModule,
    MaintenanceModule,
    BackupsModule,
    // Identity & access
    AuthModule,
    UsersModule,
    RolesModule,
    PermissionsModule,
    AdminModule,
    // Catalogue & venue
    GenresModule,
    MoviesModule,
    HallsModule,
    ShowtimesModule,
    HomepageModule,
    // Commerce
    DiscountsModule,
    PromoCodesModule,
    WalletModule,
    PaymentsModule,
    BookingsModule,
    TicketsModule,
    ScannerModule,
    // Customers & insight
    SupportModule,
    ReportsModule,
  ],
  controllers: [HealthController],
  providers: [
    // Order matters: rate limit → authenticate → authorise → maintenance gate.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: JwtAuthGuard },
    { provide: APP_GUARD, useExisting: PermissionsGuard },
    { provide: APP_GUARD, useExisting: MaintenanceGuard },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(requestContextMiddleware).forRoutes('*path');
  }
}
