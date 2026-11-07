import { Inject, Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { Prisma, Showtime } from '@prisma/client';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { cinemaDay, cinemaDayStart, formatDateTime } from '../../common/utils/format';
import { Db, PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';
import { resolveSeatPrices } from './pricing';
import { AdminShowtimeQueryDto, CreateShowtimeDto, ShowtimeQueryDto, UpdateShowtimeDto } from './showtimes.dto';

export type SeatState = 'AVAILABLE' | 'HELD' | 'SOLD' | 'BLOCKED';

@Injectable()
export class ShowtimesService {
  private readonly logger = new Logger(ShowtimesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  // ───────── Queries ─────────

  async listPublic(q: ShowtimeQueryDto) {
    const day = q.date?.slice(0, 10) ?? cinemaDay(new Date());
    const from = cinemaDayStart(day);
    const to = new Date(from.getTime() + (q.days ?? 7) * 86_400_000);
    const now = new Date();
    return this.prisma.showtime.findMany({
      where: {
        movieId: q.movieId,
        status: 'SCHEDULED',
        startsAt: { gte: from > now ? from : now, lt: to },
        movie: { isPublished: true },
      },
      orderBy: { startsAt: 'asc' },
      include: {
        movie: { select: { id: true, title: true, titleAr: true, posterUrl: true, durationMinutes: true, ageRating: true, status: true } },
        hall: { select: { id: true, nameEn: true, nameAr: true } },
        format: { select: { id: true, code: true, nameEn: true, nameAr: true } },
      },
    });
  }

  async listAdmin(q: AdminShowtimeQueryDto) {
    const where: Prisma.ShowtimeWhereInput = {
      movieId: q.movieId,
      hallId: q.hallId,
      status: q.status,
      startsAt: q.from || q.to ? { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.showtime.findMany({
        where,
        orderBy: { startsAt: 'desc' },
        ...skipTake(q),
        include: {
          movie: { select: { id: true, title: true, titleAr: true } },
          hall: { select: { id: true, nameEn: true, nameAr: true } },
          format: { select: { id: true, code: true, nameEn: true, nameAr: true } },
          _count: { select: { bookingSeats: { where: { status: 'SOLD' } }, bookings: true } },
        },
      }),
      this.prisma.showtime.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  async get(id: string) {
    const st = await this.prisma.showtime.findUnique({
      where: { id },
      include: {
        movie: { include: { genres: { include: { genre: true } } } },
        hall: { select: { id: true, code: true, nameEn: true, nameAr: true } },
        format: true,
      },
    });
    if (!st) throw AppError.notFound('SHOWTIME_NOT_FOUND', 'Showtime not found');
    const bookable = await this.bookability(st, st.movie);
    return { ...st, bookable: bookable.ok, bookingClosesAt: bookable.closesAt, unavailableReason: bookable.reason };
  }

  /** Booking window: showtime scheduled, movie published + AVAILABLE + inside its window, before cutoff. */
  async bookability(
    st: Pick<Showtime, 'status' | 'startsAt' | 'bookingCutoffMin'>,
    movie: { isPublished: boolean; status: string; bookingStartAt: Date | null; bookingEndAt: Date | null },
    now = new Date(),
  ): Promise<{ ok: boolean; reason?: string; closesAt: Date }> {
    const closesAt = new Date(st.startsAt.getTime() - st.bookingCutoffMin * 60_000);
    if (st.status !== 'SCHEDULED') return { ok: false, reason: 'SHOWTIME_NOT_SCHEDULED', closesAt };
    if (!movie.isPublished || movie.status !== 'AVAILABLE') return { ok: false, reason: 'MOVIE_NOT_BOOKABLE', closesAt };
    if (movie.bookingStartAt && now < movie.bookingStartAt) return { ok: false, reason: 'BOOKING_NOT_OPEN', closesAt };
    if (movie.bookingEndAt && now > movie.bookingEndAt) return { ok: false, reason: 'BOOKING_CLOSED', closesAt };
    if (now >= closesAt) return { ok: false, reason: 'BOOKING_CUTOFF_PASSED', closesAt };
    return { ok: true, closesAt };
  }

  async assertBookable(showtimeId: string, db: Db = this.prisma) {
    const st = await db.showtime.findUnique({ where: { id: showtimeId }, include: { movie: true } });
    if (!st) throw AppError.notFound('SHOWTIME_NOT_FOUND', 'Showtime not found');
    const b = await this.bookability(st, st.movie);
    if (!b.ok) throw AppError.conflict(b.reason!, 'Booking is not available for this showtime');
    return st;
  }

  /** Seat prices for a showtime (all seats, or a subset). */
  async seatPrices(showtimeId: string, seatIds?: string[], db: Db = this.prisma) {
    const st = await db.showtime.findUniqueOrThrow({ where: { id: showtimeId }, include: { format: true } });
    const seats = await db.seat.findMany({
      where: { hallId: st.hallId, id: seatIds ? { in: seatIds } : undefined },
      select: { id: true, levelId: true, sectionId: true },
    });
    const rules = await db.priceRule.findMany({
      where: {
        isActive: true,
        OR: [{ showtimeId: st.id }, { movieId: st.movieId, showtimeId: null }, { formatId: st.formatId, movieId: null, showtimeId: null }],
      },
    });
    return resolveSeatPrices(st, seats, rules, st.format.basePrice);
  }

  /** Seat map with live states. Expired holds count as available even before the cleanup job runs. */
  async seatMap(showtimeId: string) {
    const st = await this.prisma.showtime.findUnique({ where: { id: showtimeId }, include: { movie: true } });
    if (!st) throw AppError.notFound('SHOWTIME_NOT_FOUND', 'Showtime not found');
    const now = new Date();
    const [levels, blocks, taken, prices] = await Promise.all([
      this.prisma.hallLevel.findMany({
        where: { hallId: st.hallId },
        orderBy: { sortOrder: 'asc' },
        include: { sections: { orderBy: { sortOrder: 'asc' }, include: { seats: { orderBy: { sortOrder: 'asc' } } } } },
      }),
      this.prisma.seatBlock.findMany({ where: { seat: { hallId: st.hallId }, OR: [{ showtimeId }, { showtimeId: null }] }, select: { seatId: true } }),
      this.prisma.bookingSeat.findMany({
        where: { showtimeId, status: { in: ['HELD', 'SOLD'] } },
        select: { seatId: true, status: true, booking: { select: { holdExpiresAt: true, status: true } } },
      }),
      this.seatPrices(showtimeId),
    ]);
    const blocked = new Set(blocks.map((b) => b.seatId));
    const state = new Map<string, SeatState>();
    for (const t of taken) {
      if (t.status === 'SOLD') state.set(t.seatId, 'SOLD');
      else if (t.booking.status === 'PENDING_PAYMENT' && t.booking.holdExpiresAt && t.booking.holdExpiresAt > now) state.set(t.seatId, 'HELD');
    }
    let available = 0;
    const out = levels.map((l) => ({
      id: l.id,
      code: l.code,
      nameEn: l.nameEn,
      nameAr: l.nameAr,
      sections: l.sections.map((s) => ({
        id: s.id,
        code: s.code,
        nameEn: s.nameEn,
        nameAr: s.nameAr,
        seats: s.seats.map((seat) => {
          const st2: SeatState = !seat.isActive || blocked.has(seat.id) ? 'BLOCKED' : (state.get(seat.id) ?? 'AVAILABLE');
          if (st2 === 'AVAILABLE') available++;
          return { id: seat.id, label: seat.label, number: seat.number, state: st2, price: prices.get(seat.id)?.price ?? 0 };
        }),
      })),
    }));
    const bookable = await this.bookability(st, st.movie);
    return { showtimeId, bookable: bookable.ok, unavailableReason: bookable.reason, available, levels: out };
  }

  // ───────── Admin mutations ─────────

  private async computeTimes(movieId: string, startsAt: Date, bufferMin: number) {
    const movie = await this.prisma.movie.findUnique({ where: { id: movieId } });
    if (!movie) throw AppError.notFound('MOVIE_NOT_FOUND', 'Movie not found');
    const endsAt = new Date(startsAt.getTime() + movie.durationMinutes * 60_000);
    const blockedUntil = new Date(endsAt.getTime() + bufferMin * 60_000);
    return { movie, endsAt, blockedUntil };
  }

  /** Application-level overlap check (the PostgreSQL exclusion constraint is the final guard). */
  private async assertNoOverlap(db: Db, hallId: string, startsAt: Date, blockedUntil: Date, excludeId?: string) {
    const clash = await db.showtime.findFirst({
      where: { hallId, status: { not: 'CANCELLED' }, id: excludeId ? { not: excludeId } : undefined, startsAt: { lt: blockedUntil }, blockedUntil: { gt: startsAt } },
      include: { movie: { select: { title: true } } },
    });
    if (clash) {
      throw AppError.conflict('SHOWTIME_OVERLAP', 'Showtime overlaps another showtime in this hall (including cleaning buffer)', {
        conflictingShowtimeId: clash.id,
        conflictingMovie: clash.movie.title,
        startsAt: clash.startsAt,
        blockedUntil: clash.blockedUntil,
      });
    }
  }

  async create(dto: CreateShowtimeDto) {
    const booking = await this.settings.get('booking');
    const startsAt = new Date(dto.startsAt);
    if (startsAt <= new Date()) throw AppError.badRequest('SHOWTIME_IN_PAST', 'Showtime must start in the future');
    const bufferMin = dto.cleaningBufferMin ?? booking.defaultCleaningBufferMinutes;
    const { movie, endsAt, blockedUntil } = await this.computeTimes(dto.movieId, startsAt, bufferMin);
    const [hall, format] = await Promise.all([
      this.prisma.hall.findUnique({ where: { id: dto.hallId } }),
      this.prisma.screeningFormat.findUnique({ where: { id: dto.formatId } }),
    ]);
    if (!hall?.isActive) throw AppError.badRequest('HALL_INVALID', 'Hall not found or inactive');
    if (!format?.isActive) throw AppError.badRequest('FORMAT_INVALID', 'Screening format not found or inactive');
    return this.prisma.tx(async (tx) => {
      await this.assertNoOverlap(tx, dto.hallId, startsAt, blockedUntil);
      const st = await tx.showtime.create({
        data: {
          movieId: dto.movieId,
          hallId: dto.hallId,
          formatId: dto.formatId,
          startsAt,
          endsAt,
          blockedUntil,
          cleaningBufferMin: bufferMin,
          bookingCutoffMin: dto.bookingCutoffMin ?? booking.bookingCutoffMinutes,
          audioLanguage: dto.audioLanguage ?? movie.audioLanguage,
          subtitleLanguage: dto.subtitleLanguage ?? movie.subtitleLanguages[0] ?? null,
        },
      });
      await this.audit.record({ action: 'showtime.create', entity: 'Showtime', entityId: st.id, newValues: st }, tx);
      return st;
    });
  }

  async update(id: string, dto: UpdateShowtimeDto) {
    const before = await this.prisma.showtime.findUnique({ where: { id }, include: { movie: true } });
    if (!before) throw AppError.notFound('SHOWTIME_NOT_FOUND', 'Showtime not found');
    if (before.status !== 'SCHEDULED') throw AppError.conflict('SHOWTIME_NOT_SCHEDULED', 'Only scheduled showtimes can be edited');
    const activeSeats = await this.prisma.bookingSeat.count({ where: { showtimeId: id, status: { in: ['HELD', 'SOLD'] } } });
    if (activeSeats > 0 && ((dto.hallId && dto.hallId !== before.hallId) || (dto.movieId && dto.movieId !== before.movieId))) {
      throw AppError.conflict('SHOWTIME_HAS_BOOKINGS', 'Hall or movie cannot change once seats are booked; cancel the showtime instead');
    }
    const movieId = dto.movieId ?? before.movieId;
    const hallId = dto.hallId ?? before.hallId;
    const startsAt = dto.startsAt ? new Date(dto.startsAt) : before.startsAt;
    const bufferMin = dto.cleaningBufferMin ?? before.cleaningBufferMin;
    const { endsAt, blockedUntil } = await this.computeTimes(movieId, startsAt, bufferMin);
    const updated = await this.prisma.tx(async (tx) => {
      await this.assertNoOverlap(tx, hallId, startsAt, blockedUntil, id);
      const st = await tx.showtime.update({
        where: { id },
        data: {
          movieId,
          hallId,
          formatId: dto.formatId,
          startsAt,
          endsAt,
          blockedUntil,
          cleaningBufferMin: bufferMin,
          bookingCutoffMin: dto.bookingCutoffMin,
          audioLanguage: dto.audioLanguage,
          subtitleLanguage: dto.subtitleLanguage,
        },
      });
      await this.audit.record({ action: 'showtime.update', entity: 'Showtime', entityId: id, oldValues: before, newValues: st }, tx);
      return st;
    });
    if (startsAt.getTime() !== before.startsAt.getTime() && dto.notifyCustomers !== false) {
      void this.notifyChange(updated.id, before.startsAt, 'rescheduled');
    }
    return updated;
  }

  async notifyChange(showtimeId: string, previousStart: Date, change: string, resolutionByBooking?: Map<string, { en: string; ar: string }>) {
    const st = await this.prisma.showtime.findUniqueOrThrow({ where: { id: showtimeId }, include: { movie: true } });
    const bookings = await this.prisma.booking.findMany({
      where: { showtimeId, status: { in: ['CONFIRMED', 'CANCELLED'] }, OR: [{ userId: { not: null } }, { customerEmail: { not: null } }] },
      include: { user: { select: { preferredLanguage: true } } },
    });
    for (const b of bookings) {
      if (b.status === 'CANCELLED' && !resolutionByBooking?.has(b.id)) continue;
      const lang = b.user?.preferredLanguage ?? 'ar';
      const res = resolutionByBooking?.get(b.id);
      await this.notifications.notify({
        type: 'SHOWTIME_CHANGED',
        userId: b.userId,
        email: b.userId ? undefined : b.customerEmail,
        lang,
        vars: {
          bookingNumber: b.bookingNumber,
          movie: lang === 'ar' ? (st.movie.titleAr ?? st.movie.title) : st.movie.title,
          showtime: formatDateTime(st.startsAt, lang),
          previousShowtime: formatDateTime(previousStart, lang),
          change: change === 'cancelled' ? (lang === 'ar' ? 'تم إلغاء العرض' : 'the showtime was cancelled') : lang === 'ar' ? `الموعد الجديد ${formatDateTime(st.startsAt, lang)}` : `new time ${formatDateTime(st.startsAt, lang)}`,
          resolution: res ? (lang === 'ar' ? res.ar : res.en) : '',
        },
        data: { bookingId: b.id, showtimeId },
        link: `${this.config.appUrl}/account/bookings/${b.id}`,
      });
    }
  }

  @Interval('showtime-completion', 10 * 60_000)
  async completionJob() {
    if (!this.config.jobsEnabled) return;
    const res = await this.prisma.showtime.updateMany({ where: { status: 'SCHEDULED', endsAt: { lt: new Date() } }, data: { status: 'COMPLETED' } });
    if (res.count) this.logger.log({ msg: 'showtimes completed', count: res.count });
  }
}
