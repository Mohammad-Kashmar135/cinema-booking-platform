import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Booking, Prisma, RefundDestination } from '@prisma/client';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { PERMISSIONS } from '../../common/constants/rbac';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { humanCode } from '../../common/utils/crypto';
import { formatDateTime, formatMoney } from '../../common/utils/format';
import { normalizeEmail, normalizePhone } from '../../common/utils/normalize';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { hasPermission } from '../auth/user-context.service';
import { DiscountsService } from '../discounts/discounts.module';
import { NotificationsService } from '../notifications/notifications.service';
import { PaymentsService } from '../payments/payments.service';
import { PromoCodesService } from '../promo-codes/promo-codes.module';
import { SettingsService } from '../settings/settings.service';
import { computeTotals, DiscountCandidate, pickBestDiscount, Totals } from '../showtimes/pricing';
import { ShowtimesService } from '../showtimes/showtimes.service';
import { TicketsService } from '../tickets/tickets.service';
import { WalletService } from '../wallet/wallet.service';
import { bestAvailableSeats } from './best-seats';
import {
  BookingQueryDto,
  BoxOfficeBookingDto,
  CancelBookingDto,
  CancelShowtimeDto,
  ConfirmCashDto,
  CorrectBookingDto,
  MoveSeatDto,
  SeatSelectionDto,
} from './bookings.dto';

const bookingDetail = {
  seats: { orderBy: { seatLabel: 'asc' } },
  showtime: { include: { movie: true, hall: true, format: true } },
  payments: { orderBy: { createdAt: 'desc' }, include: { refunds: true } },
  tickets: { select: { id: true, status: true, bookingSeatId: true, usedAt: true } },
  promoCode: { select: { code: true } },
  discount: { select: { nameEn: true, nameAr: true } },
  createdBy: { select: { id: true, name: true } },
  cancelledBy: { select: { id: true, name: true } },
} satisfies Prisma.BookingInclude;

export type BookingDetail = Prisma.BookingGetPayload<{ include: typeof bookingDetail }>;

interface Quote extends Totals {
  showtimeId: string;
  seats: { seatId: string; label: string; levelCode: string; sectionCode: string; price: number }[];
  appliedDiscount: { kind: DiscountCandidate['kind']; id: string; label: string; type: string; value: number; amount: number } | null;
  currency: 'SYP';
}

/** Prisma surfaces the partial unique index violation as P2002 (or a raw 23505). */
function isSeatConflict(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return true;
  const msg = err instanceof Error ? err.message : '';
  return /booking_seats_active_seat_unique|23505/.test(msg);
}

@Injectable()
export class BookingsService implements OnModuleInit {
  private readonly logger = new Logger(BookingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly showtimes: ShowtimesService,
    private readonly discounts: DiscountsService,
    private readonly promos: PromoCodesService,
    private readonly payments: PaymentsService,
    private readonly wallet: WalletService,
    private readonly tickets: TicketsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    // Asynchronous provider confirmations (webhooks) confirm bookings through the same path.
    this.payments.onPaymentSucceeded(async (paymentId) => {
      const p = await this.prisma.payment.findUnique({ where: { id: paymentId } });
      if (p) await this.finalizeVerifiedPayment(p.bookingId, p.id).catch((err) => this.logger.warn({ msg: 'webhook confirmation failed', paymentId, err: String(err) }));
    });
  }

  // ───────────────────────── Pricing / quote ─────────────────────────

  private async validateSeats(tx: Tx | PrismaService, hallId: string, showtimeId: string, seatIds: string[]) {
    const seats = await tx.seat.findMany({ where: { id: { in: seatIds }, hallId }, include: { level: true, section: true } });
    if (seats.length !== seatIds.length) throw AppError.badRequest('SEAT_NOT_FOUND', 'One or more seats do not exist in this hall');
    const inactive = seats.filter((s) => !s.isActive);
    const blocks = await tx.seatBlock.findMany({ where: { seatId: { in: seatIds }, OR: [{ showtimeId }, { showtimeId: null }] }, include: { seat: true } });
    if (inactive.length || blocks.length) {
      throw AppError.conflict('SEAT_BLOCKED', 'Some seats are blocked', { seats: [...inactive.map((s) => s.label), ...blocks.map((b) => b.seat.label)] });
    }
    return seats;
  }

  /** Full price calculation with the single best non-stacking discount. */
  async quote(dto: SeatSelectionDto, userId: string | null, db: Tx | PrismaService = this.prisma): Promise<Quote> {
    const st = await db.showtime.findUnique({ where: { id: dto.showtimeId } });
    if (!st) throw AppError.notFound('SHOWTIME_NOT_FOUND', 'Showtime not found');
    const seats = await this.validateSeats(db, st.hallId, st.id, dto.seatIds);
    const prices = await this.showtimes.seatPrices(st.id, dto.seatIds, db);
    const lines = seats
      .map((s) => ({ seatId: s.id, label: s.label, levelCode: s.level.code, sectionCode: s.section.code, price: prices.get(s.id)!.price, sort: s.sortOrder }))
      .sort((a, b) => a.sort - b.sort)
      .map(({ sort: _s, ...rest }) => rest);
    const subtotal = lines.reduce((sum, l) => sum + l.price, 0);
    const candidates = await this.discounts.candidates(st.movieId, db);
    if (dto.promoCode) candidates.push(await this.promos.candidate(dto.promoCode, st.movieId, userId, subtotal, db));
    const best = pickBestDiscount(candidates, subtotal);
    const fees = await this.settings.get('fees');
    const totals = computeTotals(subtotal, best?.amount ?? 0, fees);
    return {
      showtimeId: st.id,
      seats: lines,
      ...totals,
      currency: 'SYP',
      appliedDiscount: best ? { kind: best.candidate.kind, id: best.candidate.id, label: best.candidate.label, type: best.candidate.type, value: best.candidate.value, amount: best.amount } : null,
    };
  }

  async bestSeats(showtimeId: string, count: number, level?: string) {
    const { maxSeatsPerBooking } = await this.settings.get('booking');
    if (count > maxSeatsPerBooking) throw AppError.badRequest('MAX_SEATS_EXCEEDED', 'Too many seats', { max: maxSeatsPerBooking });
    const map = await this.showtimes.seatMap(showtimeId);
    const seats = bestAvailableSeats(map.levels, count, level);
    if (!seats.length) throw AppError.conflict('NOT_ENOUGH_SEATS', 'Not enough available seats');
    return { seatIds: seats.map((s) => s.id), labels: seats.map((s) => s.label) };
  }

  // ───────────────────────── Holds ─────────────────────────

  /** Releases held seats of expired bookings (scoped or global). Returns affected showtime ids. */
  private async expireBookings(tx: Tx, where: Prisma.BookingWhereInput): Promise<string[]> {
    const expired = await tx.booking.findMany({ where: { status: 'PENDING_PAYMENT', ...where }, select: { id: true, showtimeId: true } });
    if (!expired.length) return [];
    // Lock the rows and re-check the status: a payment confirmation may have won the race since the SELECT above.
    const locked = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM bookings WHERE id = ANY(${expired.map((b) => b.id)}::uuid[]) AND status = 'PENDING_PAYMENT' FOR UPDATE`;
    const lockedIds = new Set(locked.map((r) => r.id));
    const ids = [...lockedIds];
    if (!ids.length) return [];
    await tx.bookingSeat.updateMany({ where: { bookingId: { in: ids }, status: 'HELD' }, data: { status: 'RELEASED' } });
    await tx.booking.updateMany({ where: { id: { in: ids }, status: 'PENDING_PAYMENT' }, data: { status: 'EXPIRED' } });
    // Pending online payments are left untouched: if the provider later confirms them, the
    // verification path re-acquires the seats or refunds automatically.
    for (const id of ids) await this.promos.release(tx, id);
    return [...new Set(expired.filter((b) => lockedIds.has(b.id)).map((b) => b.showtimeId))];
  }

  /**
   * Customer proceeds to payment: seats are held atomically and the hold timer starts now.
   * The partial unique index on booking_seats guarantees no seat is ever held/sold twice.
   */
  async createHold(user: AuthUser, dto: SeatSelectionDto) {
    if (!user.emailVerified && !user.phoneVerified) {
      throw AppError.forbidden('CONTACT_NOT_VERIFIED', 'Verify your email or phone number before booking');
    }
    const cfg = await this.settings.get('booking');
    if (dto.seatIds.length > cfg.maxSeatsPerBooking) {
      throw AppError.badRequest('MAX_SEATS_EXCEEDED', `At most ${cfg.maxSeatsPerBooking} seats per booking`, { max: cfg.maxSeatsPerBooking });
    }
    await this.showtimes.assertBookable(dto.showtimeId);
    const profile = await this.prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    let released: string[] = [];
    try {
      const booking = await this.prisma.tx(async (tx) => {
        const now = new Date();
        // Lazily free expired holds on the requested seats, and replace this user's own pending hold.
        released = await this.expireBookings(tx, {
          OR: [
            { showtimeId: dto.showtimeId, holdExpiresAt: { lt: now }, seats: { some: { seatId: { in: dto.seatIds }, status: 'HELD' } } },
            { showtimeId: dto.showtimeId, userId: user.id },
          ],
        });
        const quote = await this.quote(dto, user.id, tx);
        const created = await tx.booking.create({
          data: {
            bookingNumber: humanCode('CB', 8),
            userId: user.id,
            showtimeId: dto.showtimeId,
            status: 'PENDING_PAYMENT',
            source: 'ONLINE',
            customerName: profile.name,
            customerEmail: profile.email,
            customerPhone: profile.phone,
            holdExpiresAt: new Date(now.getTime() + cfg.holdMinutes * 60_000),
            subtotal: quote.subtotal,
            discountAmount: quote.discountAmount,
            serviceFee: quote.serviceFee,
            tax: quote.tax,
            total: quote.total,
            priceSnapshot: quote as unknown as Prisma.InputJsonValue,
            discountId: quote.appliedDiscount?.kind === 'DISCOUNT' ? quote.appliedDiscount.id : null,
            promoCodeId: quote.appliedDiscount?.kind === 'PROMO_CODE' ? quote.appliedDiscount.id : null,
            seats: {
              create: quote.seats.map((s) => ({ showtimeId: dto.showtimeId, seatId: s.seatId, seatLabel: s.label, levelCode: s.levelCode, sectionCode: s.sectionCode, price: s.price, status: 'HELD' })),
            },
          },
        });
        if (quote.appliedDiscount?.kind === 'PROMO_CODE') {
          await this.promos.reserve(tx, quote.appliedDiscount.id, user.id, created.id, quote.appliedDiscount.amount);
        }
        await this.audit.record({ action: 'booking.hold', entity: 'Booking', entityId: created.id, newValues: { seats: quote.seats.map((s) => s.label), total: quote.total } }, tx);
        return created;
      });
      for (const showtimeId of released) void this.notifications.seatsReleased(showtimeId);
      return this.detail(booking.id);
    } catch (err) {
      if (isSeatConflict(err)) throw AppError.conflict('SEAT_UNAVAILABLE', 'One or more selected seats were just taken. Please choose again.');
      throw err;
    }
  }

  /** Customer abandons the checkout before paying (this is not a booking cancellation). */
  async releaseHold(user: AuthUser, bookingId: string) {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking || booking.userId !== user.id) throw AppError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    if (booking.status !== 'PENDING_PAYMENT') throw AppError.conflict('BOOKING_NOT_PENDING', 'Only unpaid holds can be released');
    await this.prisma.tx((tx) => this.expireBookings(tx, { id: bookingId }));
    void this.notifications.seatsReleased(booking.showtimeId);
    return { success: true };
  }

  @Interval('hold-expiry', 30_000)
  async expiryJob() {
    if (!this.config.jobsEnabled) return;
    await this.expireDueHolds().catch((err) => this.logger.error({ msg: 'hold expiry failed', err: String(err) }));
  }

  async expireDueHolds(now = new Date()): Promise<number> {
    const showtimes = await this.prisma.tx((tx) => this.expireBookings(tx, { holdExpiresAt: { lt: now } }));
    for (const id of showtimes) await this.notifications.seatsReleased(id);
    return showtimes.length;
  }

  // ───────────────────────── Payment & confirmation ─────────────────────────

  private async ownedPending(user: AuthUser, bookingId: string): Promise<Booking> {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId } });
    if (!booking || booking.userId !== user.id) throw AppError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    if (booking.status === 'CONFIRMED') throw AppError.conflict('BOOKING_ALREADY_CONFIRMED', 'Booking is already paid');
    if (booking.status !== 'PENDING_PAYMENT' || !booking.holdExpiresAt || booking.holdExpiresAt <= new Date()) {
      throw AppError.conflict('HOLD_EXPIRED', 'Your seat hold has expired. Please select seats again.');
    }
    return booking;
  }

  /**
   * Customers only ever pay online with Sham Cash here. Reserving the seats to pay in person is a
   * staff-only action (`BookingsService.boxOfficeSale` with `PAY_AT_CINEMA`) performed at the
   * counter once the customer has actually arrived — it is not a self-service checkout choice.
   */
  async checkout(user: AuthUser, bookingId: string, method: 'SHAM_CASH') {
    const booking = await this.ownedPending(user, bookingId);
    if (booking.total === 0) {
      // Fully discounted booking: nothing to collect, confirm straight away.
      await this.prisma.tx(async (tx) => {
        const payment = await tx.payment.create({
          data: { bookingId, method: 'CASH', provider: 'free', amount: 0, status: 'SUCCEEDED', verifiedAt: new Date() },
        });
        await this.confirmInTx(tx, bookingId);
        await this.audit.record({ action: 'payment.succeeded', entity: 'Payment', entityId: payment.id, newValues: { method: 'FREE', amount: 0 } }, tx);
      });
      await this.afterConfirmed(bookingId);
      return { status: 'CONFIRMED' as const, booking: await this.detail(bookingId) };
    }
    const { payment, checkoutUrl } = await this.payments.startOnline(booking, 'SHAM_CASH');
    return { status: 'PAYMENT_REQUIRED' as const, paymentId: payment.id, method, checkoutUrl, amount: payment.amount, holdExpiresAt: booking.holdExpiresAt };
  }

  /** Called after the customer returns from the provider. Tickets are only issued after server-side verification. */
  async verifyPayment(user: AuthUser, bookingId: string, paymentId: string) {
    const payment = await this.prisma.payment.findUnique({ where: { id: paymentId }, include: { booking: true } });
    if (!payment || payment.bookingId !== bookingId || payment.booking.userId !== user.id) throw AppError.notFound('PAYMENT_NOT_FOUND', 'Payment not found');
    const { result } = await this.payments.verify(paymentId);
    if (result.status === 'PENDING') return { status: 'PENDING' as const, booking: await this.detail(bookingId) };
    if (result.status === 'FAILED') {
      return { status: 'FAILED' as const, reason: result.failureReason, booking: await this.detail(bookingId) };
    }
    await this.finalizeVerifiedPayment(bookingId, paymentId);
    return { status: 'CONFIRMED' as const, booking: await this.detail(bookingId) };
  }

  /**
   * Confirms a booking for a verified payment. If the hold expired meanwhile we try to re-acquire
   * the same seats; if they were taken, the payment is refunded automatically.
   */
  private async finalizeVerifiedPayment(bookingId: string, paymentId: string) {
    const booking = await this.prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const autoRefund = async (reason: string) => {
      const payment = await this.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
      if (payment.status !== 'SUCCEEDED') return;
      await this.prisma.tx((tx) => this.payments.refund(tx, { paymentId, amount: payment.amount, destination: 'ORIGINAL_METHOD', reason, actorId: null }));
    };

    if (booking.status === 'CONFIRMED') {
      // A second successful payment for an already-paid booking is refunded automatically.
      const others = await this.prisma.payment.count({
        where: { bookingId, id: { not: paymentId }, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] } },
      });
      if (others > 0) await autoRefund('Duplicate payment for an already confirmed booking');
      return;
    }
    if (booking.status === 'CANCELLED') {
      await autoRefund('Payment received for a cancelled booking');
      throw AppError.conflict('BOOKING_CANCELLED_REFUNDED', 'The booking was cancelled; the payment has been refunded.');
    }
    try {
      await this.prisma.tx(async (tx) => {
        if (booking.status === 'EXPIRED') {
          // Late verification: try to re-acquire exactly the same seats.
          const n = await tx.bookingSeat.updateMany({ where: { bookingId, status: 'RELEASED' }, data: { status: 'HELD' } });
          if (n.count === 0) throw new Error('no seats to reacquire');
          await tx.booking.update({ where: { id: bookingId }, data: { status: 'PENDING_PAYMENT' } });
          const redemption = await tx.promoRedemption.findUnique({ where: { bookingId } });
          if (redemption?.status === 'RELEASED') {
            await tx.promoRedemption.update({ where: { id: redemption.id }, data: { status: 'RESERVED' } });
            await tx.promoCode.update({ where: { id: redemption.promoCodeId }, data: { usedCount: { increment: 1 } } });
          }
        }
        await this.confirmInTx(tx, bookingId);
      });
    } catch (err) {
      if (!isSeatConflict(err) && !(err instanceof Error && err.message === 'no seats to reacquire')) throw err;
      await autoRefund('Payment verified after the seat hold expired and seats were no longer available');
      throw AppError.conflict('HOLD_EXPIRED_REFUNDED', 'Your hold expired and the seats were taken; the payment has been refunded.');
    }
    await this.afterConfirmed(bookingId);
  }

  /** Atomic confirmation: HELD → SOLD for every seat, booking CONFIRMED, tickets issued. */
  private async confirmInTx(tx: Tx, bookingId: string) {
    await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
    const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { seats: true } });
    if (booking.status === 'CONFIRMED') return;
    if (booking.status !== 'PENDING_PAYMENT') throw AppError.conflict('BOOKING_NOT_PENDING', 'Booking is not awaiting payment');
    const held = booking.seats.filter((s) => s.status === 'HELD');
    const sold = await tx.bookingSeat.updateMany({ where: { bookingId, status: 'HELD' }, data: { status: 'SOLD' } });
    if (sold.count === 0 || sold.count !== held.length) throw AppError.conflict('SEAT_UNAVAILABLE', 'Seats are no longer held');
    await tx.booking.update({ where: { id: bookingId }, data: { status: 'CONFIRMED', confirmedAt: new Date(), holdExpiresAt: null } });
    await this.promos.confirm(tx, bookingId);
    await this.tickets.issueForBooking(tx, bookingId);
    await this.audit.record({ action: 'booking.confirm', entity: 'Booking', entityId: bookingId, newValues: { status: 'CONFIRMED', total: booking.total } }, tx);
  }

  /** Post-commit side effects: notifications and ticket email (never inside the transaction). */
  private async afterConfirmed(bookingId: string) {
    const b = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { showtime: { include: { movie: true, hall: true } }, seats: { where: { status: 'SOLD' } }, payments: { where: { status: 'SUCCEEDED' } }, user: { select: { preferredLanguage: true } } },
    });
    if (!b) return;
    const lang = b.user?.preferredLanguage ?? 'ar';
    const common = {
      bookingNumber: b.bookingNumber,
      movie: lang === 'ar' ? (b.showtime.movie.titleAr ?? b.showtime.movie.title) : b.showtime.movie.title,
      showtime: formatDateTime(b.showtime.startsAt, lang),
      hall: lang === 'ar' ? b.showtime.hall.nameAr : b.showtime.hall.nameEn,
      seats: b.seats.map((s) => s.seatLabel).join(', '),
    };
    const target = { userId: b.userId, email: b.userId ? undefined : b.customerEmail, lang, link: `${this.config.appUrl}/account/bookings/${b.id}`, data: { bookingId: b.id } };
    void (async () => {
      await this.notifications.notify({ type: 'BOOKING_CONFIRMATION', ...target, vars: { ...common, total: formatMoney(b.total, lang) } });
      const p = b.payments[0];
      if (p) await this.notifications.notify({ type: 'PAYMENT_CONFIRMATION', ...target, vars: { bookingNumber: b.bookingNumber, amount: formatMoney(p.amount, lang), method: p.method } });
      await this.tickets.sendTicketsEmail(b.id);
    })().catch((err) => this.logger.warn({ msg: 'post-confirmation notifications failed', bookingId, err: String(err) }));
  }

  // ───────────────────────── Box office ─────────────────────────

  /** Walk-in sale by authorised staff: seats sold, payment recorded and tickets issued atomically. */
  /**
   * Walk-in sale at the counter. `paymentMethod: 'PAY_AT_CINEMA'` is a staff-only reservation for a
   * customer standing at the counter who is not paying this instant (e.g. stepping out to an ATM):
   * seats are held and the booking appears on the same "awaiting payment" worklist as an online
   * pay-at-the-cinema hold, to be confirmed with `confirmCash` minutes later. No payment is recorded
   * and no tickets are issued until then. Every other method sells and issues tickets immediately.
   */
  async boxOfficeSale(staff: AuthUser, dto: BoxOfficeBookingDto) {
    const cfg = await this.settings.get('booking');
    if (dto.seatIds.length > cfg.maxSeatsPerBooking) throw AppError.badRequest('MAX_SEATS_EXCEEDED', 'Too many seats', { max: cfg.maxSeatsPerBooking });
    const st = await this.prisma.showtime.findUnique({ where: { id: dto.showtimeId } });
    if (!st || st.status !== 'SCHEDULED') throw AppError.conflict('SHOWTIME_NOT_SCHEDULED', 'Showtime is not open for sale');
    if (st.startsAt <= new Date()) throw AppError.conflict('SHOWTIME_STARTED', 'Showtime has already started');
    const reserve = dto.paymentMethod === 'PAY_AT_CINEMA';
    const holdExpiresAt = reserve ? new Date(Math.min(Date.now() + cfg.inCinemaHoldMinutes * 60_000, st.startsAt.getTime())) : null;
    const phone = normalizePhone(dto.customerPhone)!;
    let bookingId = '';
    let released: string[] = [];
    try {
      await this.prisma.tx(async (tx) => {
        released = await this.expireBookings(tx, {
          showtimeId: dto.showtimeId,
          holdExpiresAt: { lt: new Date() },
          seats: { some: { seatId: { in: dto.seatIds }, status: 'HELD' } },
        });
        const quote = await this.quote(dto, null, tx);
        const booking = await tx.booking.create({
          data: {
            bookingNumber: humanCode('CB', 8),
            showtimeId: dto.showtimeId,
            status: 'PENDING_PAYMENT',
            source: 'BOX_OFFICE',
            customerName: dto.customerName,
            customerPhone: phone,
            customerEmail: normalizeEmail(dto.customerEmail),
            subtotal: quote.subtotal,
            discountAmount: quote.discountAmount,
            serviceFee: quote.serviceFee,
            tax: quote.tax,
            total: quote.total,
            priceSnapshot: quote as unknown as Prisma.InputJsonValue,
            discountId: quote.appliedDiscount?.kind === 'DISCOUNT' ? quote.appliedDiscount.id : null,
            promoCodeId: quote.appliedDiscount?.kind === 'PROMO_CODE' ? quote.appliedDiscount.id : null,
            createdById: staff.id,
            payAtVenue: reserve,
            holdExpiresAt,
            seats: {
              create: quote.seats.map((s) => ({ showtimeId: dto.showtimeId, seatId: s.seatId, seatLabel: s.label, levelCode: s.levelCode, sectionCode: s.sectionCode, price: s.price, status: 'HELD' })),
            },
          },
        });
        bookingId = booking.id;
        if (quote.appliedDiscount?.kind === 'PROMO_CODE') await this.promos.reserve(tx, quote.appliedDiscount.id, null, booking.id, quote.appliedDiscount.amount);
        if (dto.paymentMethod === 'PAY_AT_CINEMA') {
          await this.audit.record(
            {
              action: 'booking.box_office_reserve',
              entity: 'Booking',
              entityId: booking.id,
              newValues: { seats: quote.seats.map((s) => s.label), total: quote.total, holdExpiresAt, customerName: dto.customerName, customerPhone: phone },
            },
            tx,
          );
          return;
        }
        const payment = await this.payments.recordManual(tx, { bookingId: booking.id, method: dto.paymentMethod, amount: quote.total, staffId: staff.id, externalRef: dto.externalRef });
        await this.confirmInTx(tx, booking.id);
        await this.audit.record(
          {
            action: 'booking.box_office_sale',
            entity: 'Booking',
            entityId: booking.id,
            newValues: { seats: quote.seats.map((s) => s.label), total: quote.total, method: dto.paymentMethod, paymentId: payment.id, customerName: dto.customerName, customerPhone: phone },
          },
          tx,
        );
      });
    } catch (err) {
      if (isSeatConflict(err)) throw AppError.conflict('SEAT_UNAVAILABLE', 'One or more selected seats were just taken. Please choose again.');
      throw err;
    }
    for (const id of released) void this.notifications.seatsReleased(id);
    if (!reserve) await this.afterConfirmed(bookingId);
    return this.detail(bookingId);
  }

  /** Reservations waiting for the customer to pay at the cinema (box-office worklist). */
  async awaitingPayment() {
    const now = new Date();
    return this.prisma.booking.findMany({
      where: { status: 'PENDING_PAYMENT', payAtVenue: true, holdExpiresAt: { gt: now } },
      orderBy: { holdExpiresAt: 'asc' },
      take: 200,
      include: {
        seats: { where: { status: 'HELD' }, orderBy: { seatLabel: 'asc' } },
        showtime: { include: { movie: { select: { id: true, title: true, titleAr: true } }, hall: { select: { nameEn: true, nameAr: true } } } },
      },
    });
  }

  /** Staff collect the money for a "pay at the cinema" reservation: payment recorded and tickets issued atomically. */
  async confirmCash(staff: AuthUser, bookingId: string, dto: ConfirmCashDto) {
    let released = false;
    try {
      await this.prisma.tx(async (tx) => {
        const rows = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
        if (!rows.length) throw AppError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
        const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { showtime: true } });
        if (booking.status === 'CONFIRMED') throw AppError.conflict('BOOKING_ALREADY_CONFIRMED', 'Booking is already paid');
        if (!booking.payAtVenue || !['PENDING_PAYMENT', 'EXPIRED'].includes(booking.status)) {
          throw AppError.conflict('BOOKING_NOT_AWAITING_CASH', 'This booking is not waiting for payment at the cinema');
        }
        if (booking.showtime.startsAt <= new Date()) throw AppError.conflict('SHOWTIME_STARTED', 'Showtime has already started');
        if (booking.status === 'EXPIRED') {
          // Late arrival: re-acquire exactly the same seats if nobody took them (unique index decides).
          const n = await tx.bookingSeat.updateMany({ where: { bookingId, status: 'RELEASED' }, data: { status: 'HELD' } });
          if (n.count === 0) throw AppError.conflict('SEAT_UNAVAILABLE', 'The seats are no longer available');
          await tx.booking.update({ where: { id: bookingId }, data: { status: 'PENDING_PAYMENT' } });
          const redemption = await tx.promoRedemption.findUnique({ where: { bookingId } });
          if (redemption?.status === 'RELEASED') {
            await tx.promoRedemption.update({ where: { id: redemption.id }, data: { status: 'RESERVED' } });
            await tx.promoCode.update({ where: { id: redemption.promoCodeId }, data: { usedCount: { increment: 1 } } });
          }
          released = true;
        }
        const payment = await this.payments.recordManual(tx, { bookingId, method: dto.paymentMethod, amount: booking.total, staffId: staff.id, externalRef: dto.externalRef });
        await this.confirmInTx(tx, bookingId);
        await this.audit.record({ action: 'booking.confirm_cash', entity: 'Booking', entityId: bookingId, newValues: { method: dto.paymentMethod, paymentId: payment.id, total: booking.total, lateReacquire: released } }, tx);
      });
    } catch (err) {
      if (isSeatConflict(err)) throw AppError.conflict('SEAT_UNAVAILABLE', 'The seats are no longer available');
      throw err;
    }
    await this.afterConfirmed(bookingId);
    return this.detail(bookingId);
  }

  // ───────────────────────── Cancellations ─────────────────────────

  private async refundableAmount(tx: Tx, bookingId: string) {
    const payments = await tx.payment.findMany({ where: { bookingId, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED'] } } });
    return payments.map((p) => ({ payment: p, remaining: p.amount - p.refundedAmount })).filter((x) => x.remaining > 0);
  }

  /**
   * Box-office cancellation by authorised staff (customers cannot cancel online).
   * Records source, reason, time and employee; tickets are voided; seats are released.
   */
  async cancelBooking(staff: AuthUser, bookingId: string, dto: CancelBookingDto, source: 'BOX_OFFICE' | 'ADMIN' = 'BOX_OFFICE') {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId }, include: { tickets: true, showtime: true } });
    if (!booking) throw AppError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    if (booking.status !== 'CONFIRMED') throw AppError.conflict('BOOKING_NOT_CANCELLABLE', 'Only confirmed bookings can be cancelled');
    if (booking.tickets.some((t) => t.status === 'USED')) throw AppError.conflict('TICKET_ALREADY_USED', 'A ticket of this booking was already used');
    if (dto.refundDestination === 'WALLET' && !booking.userId) throw AppError.badRequest('WALLET_REQUIRES_ACCOUNT', 'Walk-in customers have no wallet');

    await this.prisma.tx(async (tx) => {
      await tx.$queryRaw`SELECT id FROM bookings WHERE id = ${bookingId}::uuid FOR UPDATE`;
      const fresh = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
      if (fresh.status !== 'CONFIRMED') throw AppError.conflict('BOOKING_NOT_CANCELLABLE', 'Booking was changed concurrently');
      await tx.bookingSeat.updateMany({ where: { bookingId, status: 'SOLD' }, data: { status: 'CANCELLED' } });
      await this.tickets.cancelForBooking(tx, bookingId);
      await tx.booking.update({
        where: { id: bookingId },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelSource: source, cancelReason: dto.reason, cancelledById: staff.id },
      });
      await this.promos.release(tx, bookingId);
      if (dto.refundDestination !== 'NONE') {
        const refundables = await this.refundableAmount(tx, bookingId);
        let toRefund = dto.refundAmount ?? refundables.reduce((s, r) => s + r.remaining, 0);
        const max = refundables.reduce((s, r) => s + r.remaining, 0);
        if (toRefund > max) throw AppError.badRequest('REFUND_EXCEEDS_PAYMENT', 'Refund exceeds the amount paid', { remaining: max, requested: toRefund });
        for (const r of refundables) {
          if (toRefund <= 0) break;
          const amount = Math.min(toRefund, r.remaining);
          await this.payments.refund(tx, { paymentId: r.payment.id, amount, destination: dto.refundDestination as RefundDestination, reason: dto.reason, actorId: staff.id });
          toRefund -= amount;
        }
      }
      await this.audit.record(
        { action: 'booking.cancel', entity: 'Booking', entityId: bookingId, oldValues: { status: 'CONFIRMED' }, newValues: { status: 'CANCELLED', source, refundDestination: dto.refundDestination, refundAmount: dto.refundAmount }, reason: dto.reason },
        tx,
      );
    });
    void this.notifications.seatsReleased(booking.showtimeId);
    return this.detail(bookingId);
  }

  /**
   * Cinema-initiated showtime cancellation: every confirmed booking is cancelled and either fully
   * refunded to its original method or credited to the customer's wallet (walk-ins are refunded).
   */
  async cancelShowtime(actor: AuthUser, showtimeId: string, dto: CancelShowtimeDto) {
    const st = await this.prisma.showtime.findUnique({ where: { id: showtimeId } });
    if (!st) throw AppError.notFound('SHOWTIME_NOT_FOUND', 'Showtime not found');
    if (st.status !== 'SCHEDULED') throw AppError.conflict('SHOWTIME_NOT_SCHEDULED', 'Showtime is not scheduled');
    const resolutions = new Map<string, { en: string; ar: string }>();
    const summary = { cancelledBookings: 0, refunded: 0, walletCredited: 0, expiredHolds: 0 };

    await this.prisma.tx(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM showtimes WHERE id = ${showtimeId}::uuid FOR UPDATE`;
        await tx.showtime.update({ where: { id: showtimeId }, data: { status: 'CANCELLED', cancelledAt: new Date(), cancelReason: dto.reason } });
        summary.expiredHolds = (await this.expireBookings(tx, { showtimeId })).length;
        const bookings = await tx.booking.findMany({ where: { showtimeId, status: 'CONFIRMED' } });
        for (const b of bookings) {
          await tx.bookingSeat.updateMany({ where: { bookingId: b.id, status: 'SOLD' }, data: { status: 'CANCELLED' } });
          await this.tickets.cancelForBooking(tx, b.id);
          await tx.booking.update({
            where: { id: b.id },
            data: { status: 'CANCELLED', cancelledAt: new Date(), cancelSource: 'SHOWTIME_CANCELLATION', cancelReason: dto.reason, cancelledById: actor.id },
          });
          await this.promos.release(tx, b.id);
          const useWallet = dto.resolution === 'WALLET_CREDIT' && Boolean(b.userId);
          for (const r of await this.refundableAmount(tx, b.id)) {
            await this.payments.refund(tx, {
              paymentId: r.payment.id,
              amount: r.remaining,
              destination: useWallet ? 'WALLET' : 'ORIGINAL_METHOD',
              reason: `Showtime cancelled: ${dto.reason}`,
              actorId: actor.id,
            });
            if (useWallet) summary.walletCredited += r.remaining;
            else summary.refunded += r.remaining;
          }
          resolutions.set(
            b.id,
            useWallet
              ? { en: `${formatMoney(b.total, 'en')} has been credited to your wallet.`, ar: `تمت إضافة ${formatMoney(b.total, 'ar')} إلى محفظتك.` }
              : { en: 'A full refund has been issued to your original payment method (cash payments are refunded at the box office).', ar: 'تم إصدار استرداد كامل إلى وسيلة الدفع الأصلية (المدفوعات النقدية تُسترد من شباك التذاكر).' },
          );
          summary.cancelledBookings++;
        }
        await this.audit.record(
          { action: 'showtime.cancel', entity: 'Showtime', entityId: showtimeId, oldValues: { status: 'SCHEDULED' }, newValues: { status: 'CANCELLED', resolution: dto.resolution, ...summary }, reason: dto.reason },
          tx,
        );
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted },
    );
    void this.showtimes.notifyChange(showtimeId, st.startsAt, 'cancelled', resolutions);
    return summary;
  }

  // ───────────────────────── Queries & admin operations ─────────────────────────

  async detail(id: string): Promise<BookingDetail> {
    const b = await this.prisma.booking.findUnique({ where: { id }, include: bookingDetail });
    if (!b) throw AppError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    for (const p of b.payments) (p as { providerPayload?: unknown }).providerPayload = undefined;
    return b;
  }

  async getForUser(user: AuthUser, id: string) {
    const b = await this.detail(id);
    if (b.userId !== user.id && !hasPermission(user, PERMISSIONS.BOOKINGS_VIEW)) throw AppError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    return b;
  }

  async myBookings(user: AuthUser, q: { page: number; pageSize: number }) {
    const where: Prisma.BookingWhereInput = { userId: user.id, status: { in: ['CONFIRMED', 'CANCELLED', 'PENDING_PAYMENT'] } };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(q),
        include: { seats: { orderBy: { seatLabel: 'asc' } }, showtime: { include: { movie: { select: { id: true, title: true, titleAr: true, posterUrl: true } }, hall: { select: { nameEn: true, nameAr: true } } } } },
      }),
      this.prisma.booking.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  /** Admin search by booking number, customer name, email or phone. */
  async search(q: BookingQueryDto) {
    const s = q.search?.trim();
    const phone = s ? normalizePhone(s) : null;
    const where: Prisma.BookingWhereInput = {
      status: q.status,
      source: q.source,
      showtimeId: q.showtimeId,
      createdAt: q.from || q.to ? { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } : undefined,
      OR: s
        ? [
            { bookingNumber: { contains: s.toUpperCase() } },
            { customerName: { contains: s, mode: 'insensitive' } },
            { customerEmail: { contains: s.toLowerCase() } },
            { customerPhone: { contains: phone && phone.length > 4 ? phone.replace('+', '') : s } },
            { user: { OR: [{ email: { contains: s.toLowerCase() } }, { name: { contains: s, mode: 'insensitive' } }] } },
          ]
        : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.booking.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(q),
        include: {
          seats: { select: { seatLabel: true, status: true } },
          showtime: { select: { startsAt: true, movie: { select: { title: true, titleAr: true } } } },
          createdBy: { select: { name: true } },
        },
      }),
      this.prisma.booking.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  /** Contact-detail corrections with a mandatory reason (audited with old/new values). */
  async correct(actor: AuthUser, id: string, dto: CorrectBookingDto) {
    const before = await this.prisma.booking.findUnique({ where: { id } });
    if (!before) throw AppError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    const data = {
      customerName: dto.customerName,
      customerPhone: dto.customerPhone ? normalizePhone(dto.customerPhone)! : undefined,
      customerEmail: dto.customerEmail ? normalizeEmail(dto.customerEmail)! : undefined,
    };
    await this.prisma.tx(async (tx) => {
      await tx.booking.update({ where: { id }, data });
      await this.audit.record(
        {
          action: 'booking.correct',
          entity: 'Booking',
          entityId: id,
          oldValues: { customerName: before.customerName, customerPhone: before.customerPhone, customerEmail: before.customerEmail },
          newValues: data,
          reason: dto.reason,
          actorId: actor.id,
        },
        tx,
      );
    });
    return this.detail(id);
  }

  /** Seat correction: moves one sold seat to another available seat; the old ticket is voided and a new one issued. */
  async moveSeat(actor: AuthUser, id: string, dto: MoveSeatDto) {
    const booking = await this.prisma.booking.findUnique({ where: { id }, include: { seats: true, showtime: true, tickets: true } });
    if (!booking || booking.status !== 'CONFIRMED') throw AppError.conflict('BOOKING_NOT_CONFIRMED', 'Only confirmed bookings can be corrected');
    const current = booking.seats.find((s) => s.id === dto.bookingSeatId && s.status === 'SOLD');
    if (!current) throw AppError.notFound('BOOKING_SEAT_NOT_FOUND', 'Seat not part of this booking');
    if (booking.tickets.find((t) => t.bookingSeatId === current.id)?.status === 'USED') throw AppError.conflict('TICKET_ALREADY_USED', 'Ticket already used');
    try {
      await this.prisma.tx(async (tx) => {
        const [seat] = await this.validateSeats(tx, booking.showtime.hallId, booking.showtimeId, [dto.toSeatId]);
        await tx.bookingSeat.update({ where: { id: current.id }, data: { status: 'CANCELLED' } });
        await this.tickets.cancelForBooking(tx, id, [current.id]);
        await tx.bookingSeat.create({
          data: { bookingId: id, showtimeId: booking.showtimeId, seatId: seat.id, seatLabel: seat.label, levelCode: seat.level.code, sectionCode: seat.section.code, price: current.price, status: 'SOLD' },
        });
        await this.tickets.issueForBooking(tx, id);
        await this.audit.record(
          { action: 'booking.move_seat', entity: 'Booking', entityId: id, oldValues: { seat: current.seatLabel }, newValues: { seat: seat.label, price: current.price }, reason: dto.reason, actorId: actor.id },
          tx,
        );
      });
    } catch (err) {
      if (isSeatConflict(err)) throw AppError.conflict('SEAT_UNAVAILABLE', 'Target seat is not available');
      throw err;
    }
    void this.notifications.seatsReleased(booking.showtimeId);
    return this.detail(id);
  }

  async resendTickets(actor: AuthUser, id: string) {
    const b = await this.prisma.booking.findUnique({ where: { id } });
    if (!b || b.status !== 'CONFIRMED') throw AppError.conflict('BOOKING_NOT_CONFIRMED', 'Only confirmed bookings have tickets');
    if (!b.userId && !b.customerEmail) throw AppError.badRequest('NO_RECIPIENT', 'This booking has no email or account to send to');
    await this.tickets.sendTicketsEmail(id);
    this.audit.recordAsync({ action: 'booking.resend_tickets', entity: 'Booking', entityId: id, actorId: actor.id });
    return { success: true };
  }
}
