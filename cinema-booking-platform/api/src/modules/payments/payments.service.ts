import { Inject, Injectable, Logger } from '@nestjs/common';
import { Payment, PaymentMethod, PaymentStatus, Prisma, RefundDestination } from '@prisma/client';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { WalletService } from '../wallet/wallet.service';
import { MockOutcome, MockPaymentGateway } from './gateway/mock.gateway';
import type { PaymentGateway, VerificationResult } from './gateway/payment-gateway';
import { ShamCashGateway } from './gateway/sham-cash.gateway';

export interface RefundInput {
  paymentId: string;
  amount: number;
  destination: RefundDestination;
  reason: string;
  actorId?: string | null;
}

type SucceededHandler = (paymentId: string) => Promise<void>;

@Injectable()
export class PaymentsService {
  private readonly logger = new Logger(PaymentsService.name);
  private succeededHandler?: SucceededHandler;

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: WalletService,
    private readonly audit: AuditService,
    private readonly mock: MockPaymentGateway,
    private readonly shamCash: ShamCashGateway,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** Bookings registers how to confirm a booking when an asynchronous provider event arrives. */
  onPaymentSucceeded(handler: SucceededHandler): void {
    this.succeededHandler = handler;
  }

  gateway(method: PaymentMethod): PaymentGateway {
    if (method === 'MOCK') return this.mock;
    if (method === 'SHAM_CASH') return this.shamCash;
    throw AppError.badRequest('PAYMENT_METHOD_INVALID', 'Not an online payment method');
  }

  availableMethods() {
    return {
      online: [
        ...(this.mock.enabled ? ['MOCK'] : []),
        ...(this.shamCash.enabled ? ['SHAM_CASH'] : []),
        'WALLET',
      ],
      boxOffice: ['CASH', 'SHAM_CASH'],
      shamCashOnlineConfigured: this.shamCash.enabled,
    };
  }

  /** Creates a PENDING online payment and a provider checkout session. */
  async startOnline(booking: { id: string; bookingNumber: string; total: number; customerName: string; customerEmail: string | null; customerPhone: string | null }, method: 'MOCK' | 'SHAM_CASH') {
    const gateway = this.gateway(method);
    if (!gateway.enabled) throw AppError.unavailable('PAYMENT_PROVIDER_NOT_CONFIGURED', `${method} payments are not available`);
    // Earlier pending attempts stay PENDING: the provider may still complete them, in which case
    // the booking flow refunds any duplicate automatically.
    const payment = await this.prisma.payment.create({
      data: { bookingId: booking.id, method, provider: method.toLowerCase(), amount: booking.total, status: 'PENDING' },
    });
    try {
      const intent = await gateway.createIntent({
        paymentId: payment.id,
        bookingNumber: booking.bookingNumber,
        amount: booking.total,
        currency: 'SYP',
        customer: { name: booking.customerName, email: booking.customerEmail, phone: booking.customerPhone },
        returnUrl: `${this.config.appUrl}/checkout/return/${payment.id}`,
      });
      const updated = await this.prisma.payment.update({
        where: { id: payment.id },
        data: { providerRef: intent.providerRef, providerPayload: (intent.payload ?? {}) as Prisma.InputJsonValue },
      });
      return { payment: updated, checkoutUrl: intent.checkoutUrl };
    } catch (err) {
      await this.prisma.payment.update({ where: { id: payment.id }, data: { status: 'FAILED', failureReason: err instanceof Error ? err.message : String(err) } });
      throw err;
    }
  }

  /** Mock checkout page action (development/testing only). */
  async completeMock(paymentId: string, outcome: MockOutcome) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment || payment.method !== 'MOCK' || !payment.providerRef) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');
    if (payment.status !== 'PENDING') throw AppError.conflict('PAYMENT_NOT_PENDING', 'Payment is no longer pending');
    const payload = this.mock.complete(payment.providerRef, payment.amount, outcome);
    return this.prisma.payment.update({ where: { id: paymentId }, data: { providerPayload: payload as Prisma.InputJsonValue } });
  }

  /**
   * Server-side verification with the provider. Updates the payment record; the caller decides
   * what to do with the booking. Amount and currency must match exactly.
   */
  async verify(paymentId: string): Promise<{ payment: Payment; result: VerificationResult }> {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId } });
    if (!payment) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');
    if (payment.status === 'SUCCEEDED' || payment.status === 'REFUNDED' || payment.status === 'PARTIALLY_REFUNDED') {
      return { payment, result: { status: 'SUCCEEDED', amount: payment.amount, currency: payment.currency } };
    }
    if (payment.status !== 'PENDING' || !payment.providerRef) {
      return { payment, result: { status: 'FAILED', amount: payment.amount, currency: payment.currency, failureReason: payment.failureReason ?? 'Not pending' } };
    }
    const result = await this.gateway(payment.method).verify(payment.providerRef, (payment.providerPayload as Record<string, unknown>) ?? null);
    if (result.status === 'SUCCEEDED' && (result.amount !== payment.amount || result.currency !== 'SYP')) {
      result.status = 'FAILED';
      result.failureReason = 'Amount or currency mismatch';
      this.logger.warn({ msg: 'payment amount mismatch', paymentId, expected: payment.amount, got: result.amount });
    }
    if (result.status === 'PENDING') return { payment, result };
    const status: PaymentStatus = result.status === 'SUCCEEDED' ? 'SUCCEEDED' : 'FAILED';
    const updated = await this.prisma.payment.updateMany({
      where: { id: paymentId, status: 'PENDING' },
      data: { status, verifiedAt: new Date(), failureReason: result.failureReason ?? null },
    });
    const fresh = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
    if (updated.count === 1) {
      this.audit.recordAsync({ action: `payment.${status.toLowerCase()}`, entity: 'Payment', entityId: paymentId, newValues: { status, amount: payment.amount, method: payment.method } });
    }
    return { payment: fresh, result };
  }

  /** Provider webhook (asynchronous confirmation). The event is only a trigger; we re-verify. */
  async handleWebhook(providerRef: string) {
    const payment = await this.prisma.payment.findUnique({ where: { providerRef } });
    if (!payment) return { received: true };
    const { result } = await this.verify(payment.id);
    if (result.status === 'SUCCEEDED' && this.succeededHandler) await this.succeededHandler(payment.id);
    return { received: true };
  }

  /** Box-office cash / Sham Cash payments recorded by an employee. */
  recordManual(tx: Tx, input: { bookingId: string; method: 'CASH' | 'SHAM_CASH'; amount: number; staffId: string; externalRef?: string }) {
    return tx.payment.create({
      data: {
        bookingId: input.bookingId,
        method: input.method,
        provider: input.method === 'CASH' ? 'cash' : 'sham_cash_manual',
        status: 'SUCCEEDED',
        amount: input.amount,
        externalRef: input.externalRef,
        recordedById: input.staffId,
        verifiedAt: new Date(),
      },
    });
  }

  /**
   * Refunds part or all of a payment. The payment row is locked and cumulative refunds can never
   * exceed the original amount (also enforced by a CHECK constraint on refundedAmount).
   */
  async refund(tx: Tx, input: RefundInput) {
    if (!Number.isInteger(input.amount) || input.amount <= 0) throw AppError.badRequest('REFUND_AMOUNT_INVALID', 'Refund amount must be a positive whole number');
    if (!input.reason?.trim()) throw AppError.badRequest('REASON_REQUIRED', 'A refund reason is required');
    const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM payments WHERE id = ${input.paymentId}::uuid FOR UPDATE`;
    if (!rows.length) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');
    const payment = await tx.payment.findUniqueOrThrow({ where: { id: input.paymentId }, include: { booking: true } });
    if (!['SUCCEEDED', 'PARTIALLY_REFUNDED'].includes(payment.status)) throw AppError.conflict('PAYMENT_NOT_REFUNDABLE', 'Only successful payments can be refunded');
    const agg = await tx.refund.aggregate({ _sum: { amount: true }, where: { paymentId: payment.id } });
    const alreadyRefunded = agg._sum.amount ?? 0;
    const remaining = payment.amount - alreadyRefunded;
    if (input.amount > remaining) {
      throw AppError.badRequest('REFUND_EXCEEDS_PAYMENT', 'Refunds cannot exceed the original payment', { remaining, requested: input.amount });
    }

    let destination = input.destination;
    let providerRef: string | undefined;
    if (destination === 'ORIGINAL_METHOD') {
      if (payment.method === 'WALLET') destination = 'WALLET';
      else if (payment.method === 'CASH') destination = 'CASH';
      else if (payment.method === 'SHAM_CASH' && !payment.providerRef) destination = 'CASH'; // box-office Sham Cash: refunded at the counter
      else {
        const r = await this.gateway(payment.method).refund(payment.providerRef!, input.amount, input.reason);
        if (!r.ok) throw AppError.unavailable('PROVIDER_REFUND_FAILED', r.error ?? 'Provider refund failed');
        providerRef = r.providerRef;
      }
    }
    if (destination === 'WALLET') {
      if (!payment.booking.userId) throw AppError.badRequest('WALLET_REQUIRES_ACCOUNT', 'Walk-in customers have no wallet');
    }

    const refund = await tx.refund.create({
      data: { paymentId: payment.id, bookingId: payment.bookingId, amount: input.amount, destination, reason: input.reason, providerRef, performedById: input.actorId ?? undefined },
    });
    if (destination === 'WALLET') {
      await this.wallet.credit(tx, {
        userId: payment.booking.userId!,
        amount: input.amount,
        type: 'REFUND',
        reason: input.reason,
        bookingId: payment.bookingId,
        paymentId: payment.id,
        performedById: input.actorId,
      });
    }
    const refundedAmount = alreadyRefunded + input.amount;
    await tx.payment.update({
      where: { id: payment.id },
      data: { refundedAmount, status: refundedAmount >= payment.amount ? 'REFUNDED' : 'PARTIALLY_REFUNDED' },
    });
    await this.audit.record(
      { action: 'payment.refund', entity: 'Payment', entityId: payment.id, oldValues: { refundedAmount: alreadyRefunded }, newValues: { refundedAmount, amount: input.amount, destination }, reason: input.reason, actorId: input.actorId ?? undefined },
      tx,
    );
    return refund;
  }

  async list(q: { page: number; pageSize: number; status?: PaymentStatus; method?: PaymentMethod; search?: string; from?: string; to?: string }) {
    const where: Prisma.PaymentWhereInput = {
      status: q.status,
      method: q.method,
      createdAt: q.from || q.to ? { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } : undefined,
      booking: q.search
        ? { OR: [{ bookingNumber: { contains: q.search.toUpperCase() } }, { customerName: { contains: q.search, mode: 'insensitive' } }, { customerPhone: { contains: q.search } }] }
        : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.payment.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(q),
        include: {
          booking: { select: { id: true, bookingNumber: true, customerName: true, status: true } },
          recordedBy: { select: { name: true } },
          refunds: { orderBy: { createdAt: 'desc' } },
        },
      }),
      this.prisma.payment.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  async get(id: string) {
    const p = await this.prisma.payment.findUnique({
      where: { id },
      include: { booking: true, refunds: { include: { performedBy: { select: { name: true } } } }, recordedBy: { select: { name: true } } },
    });
    if (!p) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');
    const { providerPayload: _hidden, ...safe } = p;
    return safe;
  }
}
