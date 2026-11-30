import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import PDFDocument from 'pdfkit';
import * as QRCode from 'qrcode';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { PERMISSIONS } from '../../common/constants/rbac';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { randomToken, sha256 } from '../../common/utils/crypto';
import { formatDateTime, formatMoney } from '../../common/utils/format';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { hasPermission } from '../auth/user-context.service';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsService } from '../settings/settings.service';

/** QR payload format: versioned prefix + opaque random token. Contains no personal data. */
export const QR_PREFIX = 'CBT1:';
export const qrPayload = (token: string) => `${QR_PREFIX}${token}`;
export function parseQrPayload(payload: string): string | null {
  const v = payload.trim();
  const token = v.startsWith(QR_PREFIX) ? v.slice(QR_PREFIX.length) : v;
  return /^[A-Za-z0-9_-]{20,64}$/.test(token) ? token : null;
}

export const ticketInclude = {
  bookingSeat: { include: { seat: { include: { level: true, section: true } } } },
  booking: {
    include: {
      showtime: { include: { movie: true, hall: true, format: true } },
    },
  },
} satisfies Prisma.TicketInclude;

export type TicketWithDetails = Prisma.TicketGetPayload<{ include: typeof ticketInclude }>;

export function presentTicket(t: TicketWithDetails) {
  const st = t.booking.showtime;
  const seat = t.bookingSeat.seat;
  return {
    id: t.id,
    status: t.status,
    qrPayload: qrPayload(t.token),
    usedAt: t.usedAt,
    issuedAt: t.issuedAt,
    bookingId: t.bookingId,
    bookingNumber: t.booking.bookingNumber,
    movie: { id: st.movie.id, title: st.movie.title, titleAr: st.movie.titleAr, posterUrl: st.movie.posterUrl, ageRating: st.movie.ageRating },
    showtime: { id: st.id, startsAt: st.startsAt, endsAt: st.endsAt, format: st.format.code },
    hall: { nameEn: st.hall.nameEn, nameAr: st.hall.nameAr },
    level: { code: seat.level.code, nameEn: seat.level.nameEn, nameAr: seat.level.nameAr },
    row: { code: seat.section.code, nameEn: seat.section.nameEn, nameAr: seat.section.nameAr },
    seat: t.bookingSeat.seatLabel,
    price: t.bookingSeat.price,
  };
}

@Injectable()
export class TicketsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** One ticket (and one independent QR token) per sold seat. Idempotent. */
  async issueForBooking(tx: Tx, bookingId: string): Promise<number> {
    const seats = await tx.bookingSeat.findMany({ where: { bookingId, status: 'SOLD', ticket: null } });
    for (const s of seats) {
      const token = randomToken(24);
      await tx.ticket.create({ data: { bookingId, bookingSeatId: s.id, token, tokenHash: sha256(token) } });
    }
    return seats.length;
  }

  async cancelForBooking(tx: Tx, bookingId: string, bookingSeatIds?: string[]): Promise<number> {
    const res = await tx.ticket.updateMany({
      where: { bookingId, status: 'VALID', bookingSeatId: bookingSeatIds ? { in: bookingSeatIds } : undefined },
      data: { status: 'CANCELLED' },
    });
    return res.count;
  }

  private async assertAccess(bookingId: string, user: AuthUser) {
    const booking = await this.prisma.booking.findUnique({ where: { id: bookingId }, select: { userId: true } });
    if (!booking || (booking.userId !== user.id && !hasPermission(user, PERMISSIONS.BOOKINGS_VIEW))) {
      throw AppError.notFound('BOOKING_NOT_FOUND', 'Booking not found');
    }
  }

  async myTickets(userId: string, scope: 'upcoming' | 'past' = 'upcoming') {
    const now = new Date();
    const tickets = await this.prisma.ticket.findMany({
      where: {
        booking: {
          userId,
          status: { in: ['CONFIRMED', 'CANCELLED'] },
          showtime: scope === 'upcoming' ? { endsAt: { gte: now } } : { endsAt: { lt: now } },
        },
      },
      include: ticketInclude,
      orderBy: [{ booking: { showtime: { startsAt: scope === 'upcoming' ? 'asc' : 'desc' } } }, { bookingSeat: { seatLabel: 'asc' } }],
      take: 200,
    });
    return tickets.map(presentTicket);
  }

  async forBooking(bookingId: string, user: AuthUser) {
    await this.assertAccess(bookingId, user);
    const tickets = await this.prisma.ticket.findMany({ where: { bookingId }, include: ticketInclude, orderBy: { bookingSeat: { seatLabel: 'asc' } } });
    return tickets.map(presentTicket);
  }

  async pdfForUser(bookingId: string, user: AuthUser): Promise<{ filename: string; buffer: Buffer }> {
    await this.assertAccess(bookingId, user);
    return this.pdf(bookingId);
  }

  /** Printable PDF — one page per ticket with its own QR code. */
  async pdf(bookingId: string): Promise<{ filename: string; buffer: Buffer }> {
    const tickets = await this.prisma.ticket.findMany({ where: { bookingId }, include: ticketInclude, orderBy: { bookingSeat: { seatLabel: 'asc' } } });
    if (!tickets.length) throw AppError.notFound('TICKETS_NOT_FOUND', 'No tickets for this booking');
    const cinema = await this.settings.get('cinema');
    const booking = tickets[0].booking;
    const doc = new PDFDocument({ size: [420, 595], margin: 28, info: { Title: `Tickets ${booking.bookingNumber}`, Author: cinema.nameEn } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));

    for (let i = 0; i < tickets.length; i++) {
      const t = presentTicket(tickets[i]);
      if (i > 0) doc.addPage();
      const w = doc.page.width;
      doc.rect(0, 0, w, doc.page.height).fill('#0e0e13');
      doc.rect(0, 0, w, 6).fill('#e50914');
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(16).text(cinema.nameEn, 28, 26);
      doc.fillColor('#9a9aa6').font('Helvetica').fontSize(9).text(`Booking ${t.bookingNumber}  ·  Ticket ${i + 1} of ${tickets.length}`, 28, 48);
      doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(20).text(t.movie.title, 28, 78, { width: w - 56 });
      const y0 = doc.y + 12;
      const rows: [string, string][] = [
        ['Date & time', formatDateTime(t.showtime.startsAt, 'en')],
        ['Hall', t.hall.nameEn],
        ['Level', t.level.nameEn],
        ['Row / Section', t.row.code],
        ['Seat', t.seat],
        ['Format', t.showtime.format],
        ['Price', formatMoney(t.price, 'en')],
        ['Status', t.status],
      ];
      rows.forEach(([k, v], idx) => {
        const y = y0 + idx * 22;
        doc.fillColor('#8b8b96').font('Helvetica').fontSize(9).text(k.toUpperCase(), 28, y);
        doc.fillColor(k === 'Status' && t.status !== 'VALID' ? '#ff6b6b' : '#ffffff').font('Helvetica-Bold').fontSize(12).text(v, 150, y - 2);
      });
      const qr = await QRCode.toBuffer(t.qrPayload, { errorCorrectionLevel: 'M', margin: 1, width: 360, color: { dark: '#000000', light: '#ffffff' } });
      const size = 180;
      doc.image(qr, (w - size) / 2, y0 + rows.length * 22 + 16, { width: size, height: size });
      doc.fillColor('#8b8b96').font('Helvetica').fontSize(8).text('Present this QR code at the entrance. Each ticket admits one person once.', 28, doc.page.height - 48, {
        width: w - 56,
        align: 'center',
      });
    }
    doc.end();
    return { filename: `tickets-${booking.bookingNumber}.pdf`, buffer: await done };
  }

  /** Emails the PDF tickets (registered or walk-in customer with an email). */
  async sendTicketsEmail(bookingId: string): Promise<void> {
    const booking = await this.prisma.booking.findUnique({
      where: { id: bookingId },
      include: { showtime: { include: { movie: true } }, seats: { where: { status: 'SOLD' } }, user: { select: { preferredLanguage: true } } },
    });
    if (!booking || booking.status !== 'CONFIRMED') return;
    const lang = booking.user?.preferredLanguage ?? 'ar';
    const { filename, buffer } = await this.pdf(bookingId);
    await this.notifications.notify({
      type: 'TICKET_ISSUED',
      userId: booking.userId,
      email: booking.userId ? undefined : booking.customerEmail,
      lang,
      vars: {
        bookingNumber: booking.bookingNumber,
        movie: lang === 'ar' ? (booking.showtime.movie.titleAr ?? booking.showtime.movie.title) : booking.showtime.movie.title,
        showtime: formatDateTime(booking.showtime.startsAt, lang),
        seats: booking.seats.map((s) => s.seatLabel).join(', '),
        ticketCount: booking.seats.length,
      },
      attachments: [{ filename, content: buffer, contentType: 'application/pdf' }],
      data: { bookingId },
      link: `${this.config.appUrl}/account/bookings/${bookingId}`,
    });
  }
}
