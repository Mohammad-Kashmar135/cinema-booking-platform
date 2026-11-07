import { Body, Controller, Get, Headers, HttpCode, Module, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { PaymentMethod, PaymentStatus, RefundDestination } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, Length, Min } from 'class-validator';
import type { Request } from 'express';
import { PERMISSIONS } from '../../common/constants/rbac';
import { PaginationQueryDto } from '../../common/dto/pagination.dto';
import { CurrentUser, Public, RequirePermissions } from '../../common/decorators/auth.decorators';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../prisma/prisma.service';
import { WalletModule } from '../wallet/wallet.module';
import { MockPaymentGateway } from './gateway/mock.gateway';
import { ShamCashGateway } from './gateway/sham-cash.gateway';
import { PaymentsService } from './payments.service';

class PaymentQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: PaymentStatus }) @IsOptional() @IsEnum(PaymentStatus) status?: PaymentStatus;
  @ApiPropertyOptional({ enum: PaymentMethod }) @IsOptional() @IsEnum(PaymentMethod) method?: PaymentMethod;
  @ApiPropertyOptional() @IsOptional() @IsDateString() from?: string;
  @ApiPropertyOptional() @IsOptional() @IsDateString() to?: string;
}
class MockCompleteDto {
  @ApiProperty({ enum: ['APPROVED', 'DECLINED'] }) @IsIn(['APPROVED', 'DECLINED']) outcome!: 'APPROVED' | 'DECLINED';
}
class RefundDto {
  @ApiProperty({ description: 'SYP' }) @Type(() => Number) @IsInt() @Min(1) amount!: number;
  @ApiProperty({ enum: RefundDestination }) @IsEnum(RefundDestination) destination!: RefundDestination;
  @ApiProperty() @IsString() @Length(3, 500) reason!: string;
}

@ApiTags('payments')
@Controller('payments')
class PaymentsController {
  constructor(
    private readonly payments: PaymentsService,
    private readonly prisma: PrismaService,
    private readonly shamCash: ShamCashGateway,
  ) {}

  @Public()
  @Get('methods')
  @ApiOperation({ summary: 'Available payment methods' })
  methods() {
    return this.payments.availableMethods();
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PAYMENTS_VIEW)
  @Get()
  list(@Query() q: PaymentQueryDto) {
    return this.payments.list(q);
  }

  @ApiBearerAuth()
  @Get(':id/checkout')
  @ApiOperation({ summary: 'Checkout details for the hosted (mock) payment page — owner only' })
  async checkout(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() user: AuthUser) {
    const p = await this.prisma.payment.findUnique({ where: { id }, include: { booking: { select: { userId: true, bookingNumber: true, holdExpiresAt: true, id: true } } } });
    if (!p || (p.booking.userId !== user.id && !user.isStaff)) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');
    return { id: p.id, method: p.method, status: p.status, amount: p.amount, currency: p.currency, bookingId: p.booking.id, bookingNumber: p.booking.bookingNumber, holdExpiresAt: p.booking.holdExpiresAt };
  }

  @ApiBearerAuth()
  @HttpCode(200)
  @Post(':id/mock/complete')
  @ApiOperation({ summary: 'Mock provider hosted page: approve or decline (development only)' })
  async mockComplete(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MockCompleteDto, @CurrentUser() user: AuthUser) {
    const p = await this.prisma.payment.findUnique({ where: { id }, include: { booking: { select: { userId: true } } } });
    if (!p || p.booking.userId !== user.id) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');
    const updated = await this.payments.completeMock(id, dto.outcome);
    return { id: updated.id, status: updated.status, outcome: dto.outcome };
  }

  @Public()
  @HttpCode(200)
  @Post('webhooks/sham-cash')
  @ApiOperation({ summary: 'Sham Cash asynchronous notification (signature-verified, re-verified server-side)' })
  async shamCashWebhook(@Req() req: Request & { rawBody?: Buffer }, @Headers('x-signature') signature?: string) {
    const raw = req.rawBody?.toString('utf8') ?? JSON.stringify(req.body ?? {});
    if (!this.shamCash.verifyWebhookSignature(raw, signature)) throw AppError.unauthorized('WEBHOOK_SIGNATURE_INVALID', 'Invalid signature');
    const ref = (req.body as { id?: string; payment_id?: string })?.id ?? (req.body as { payment_id?: string })?.payment_id;
    if (!ref) throw AppError.badRequest('WEBHOOK_PAYLOAD_INVALID', 'Missing payment reference');
    return this.payments.handleWebhook(ref);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.PAYMENTS_VIEW)
  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.payments.get(id);
  }

  @ApiBearerAuth()
  @RequirePermissions(PERMISSIONS.REFUNDS_MANAGE)
  @Post(':id/refunds')
  @ApiOperation({ summary: 'Refund part or all of a payment (cumulative refunds capped at the payment amount)' })
  refund(@Param('id', ParseUUIDPipe) id: string, @Body() dto: RefundDto, @CurrentUser() user: AuthUser) {
    return this.prisma.tx((tx) => this.payments.refund(tx, { paymentId: id, amount: dto.amount, destination: dto.destination, reason: dto.reason, actorId: user.id }));
  }
}

@Module({
  imports: [WalletModule],
  controllers: [PaymentsController],
  providers: [PaymentsService, MockPaymentGateway, ShamCashGateway],
  exports: [PaymentsService],
})
export class PaymentsModule {}
