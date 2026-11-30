import { Injectable } from '@nestjs/common';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { SettingsService } from '../settings/settings.service';

export interface Range {
  from: Date;
  to: Date;
}

const n = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));
const pct = (num: number, den: number): number => (den > 0 ? Math.round((num / den) * 10_000) / 100 : 0);

export type ReportType = 'overview' | 'movies' | 'showtimes' | 'payments' | 'levels';

/**
 * Analytical reports computed with set-based SQL in PostgreSQL (no row-by-row processing).
 * Sales are attributed to the confirmation time; occupancy to the showtime start time.
 */
@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  static range(from?: string, to?: string): Range {
    const end = to ? new Date(to) : new Date();
    const start = from ? new Date(from) : new Date(end.getTime() - 30 * 86_400_000);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) throw AppError.badRequest('DATE_RANGE_INVALID', 'Invalid date range');
    if (end.getTime() - start.getTime() > 3 * 366 * 86_400_000) throw AppError.badRequest('DATE_RANGE_TOO_LARGE', 'Maximum range is 3 years');
    return { from: start, to: end };
  }

  async overview(r: Range) {
    const [sales] = await this.prisma.$queryRaw<{ bookings: bigint; gross: bigint; discounts: bigint; fees: bigint; tax: bigint }[]>`
      SELECT COUNT(*)::bigint AS bookings, COALESCE(SUM(total),0)::bigint AS gross, COALESCE(SUM("discountAmount"),0)::bigint AS discounts,
             COALESCE(SUM("serviceFee"),0)::bigint AS fees, COALESCE(SUM(tax),0)::bigint AS tax
      FROM bookings WHERE "confirmedAt" >= ${r.from} AND "confirmedAt" <= ${r.to} AND status IN ('CONFIRMED','CANCELLED')`;
    const [tickets] = await this.prisma.$queryRaw<{ tickets: bigint }[]>`
      SELECT COUNT(*)::bigint AS tickets FROM booking_seats bs JOIN bookings b ON b.id = bs."bookingId"
      WHERE b."confirmedAt" >= ${r.from} AND b."confirmedAt" <= ${r.to} AND bs.status = 'SOLD'`;
    const [money] = await this.prisma.$queryRaw<{ collected: bigint; refunded: bigint }[]>`
      SELECT
        (SELECT COALESCE(SUM(amount),0) FROM payments WHERE "verifiedAt" >= ${r.from} AND "verifiedAt" <= ${r.to} AND status IN ('SUCCEEDED','PARTIALLY_REFUNDED','REFUNDED'))::bigint AS collected,
        (SELECT COALESCE(SUM(amount),0) FROM refunds WHERE "createdAt" >= ${r.from} AND "createdAt" <= ${r.to})::bigint AS refunded`;
    const occ = await this.occupancyTotals(r);
    const t = n(tickets.tickets);
    return {
      range: r,
      currency: 'SYP',
      bookings: n(sales.bookings),
      ticketsSold: t,
      grossSales: n(sales.gross),
      discounts: n(sales.discounts),
      serviceFees: n(sales.fees),
      tax: n(sales.tax),
      collected: n(money.collected),
      refunded: n(money.refunded),
      netRevenue: n(money.collected) - n(money.refunded),
      averageTicketPrice: t ? Math.round((n(sales.gross) - n(sales.fees) - n(sales.tax)) / t) : 0,
      occupancy: occ,
    };
  }

  private async occupancyTotals(r: Range) {
    const [row] = await this.prisma.$queryRaw<{ showtimes: bigint; capacity: bigint; sold: bigint }[]>`
      WITH st AS (
        SELECT s.id, s."hallId" FROM showtimes s
        WHERE s."startsAt" >= ${r.from} AND s."startsAt" <= ${r.to} AND s.status <> 'CANCELLED'
      )
      SELECT COUNT(*)::bigint AS showtimes,
             COALESCE(SUM((SELECT COUNT(*) FROM seats se WHERE se."hallId" = st."hallId" AND se."isActive")),0)::bigint AS capacity,
             COALESCE(SUM((SELECT COUNT(*) FROM booking_seats bs WHERE bs."showtimeId" = st.id AND bs.status = 'SOLD')),0)::bigint AS sold
      FROM st`;
    return { showtimes: n(row.showtimes), capacity: n(row.capacity), sold: n(row.sold), rate: pct(n(row.sold), n(row.capacity)) };
  }

  async byMovie(r: Range) {
    const rows = await this.prisma.$queryRaw<{ movieId: string; title: string; titleAr: string | null; bookings: bigint; tickets: bigint; revenue: bigint }[]>`
      SELECT m.id AS "movieId", m.title, m."titleAr",
             COUNT(b.id)::bigint AS bookings,
             COALESCE(SUM((SELECT COUNT(*) FROM booking_seats bs WHERE bs."bookingId" = b.id AND bs.status = 'SOLD')),0)::bigint AS tickets,
             COALESCE(SUM(b.total),0)::bigint AS revenue
      FROM bookings b
      JOIN showtimes s ON s.id = b."showtimeId"
      JOIN movies m ON m.id = s."movieId"
      WHERE b."confirmedAt" >= ${r.from} AND b."confirmedAt" <= ${r.to} AND b.status = 'CONFIRMED'
      GROUP BY m.id, m.title, m."titleAr"
      ORDER BY revenue DESC`;
    return rows.map((x) => ({ movieId: x.movieId, title: x.title, titleAr: x.titleAr, bookings: n(x.bookings), tickets: n(x.tickets), revenue: n(x.revenue) }));
  }

  async bestSelling(r: Range, limit = 10) {
    return (await this.byMovie(r)).sort((a, b) => b.tickets - a.tickets).slice(0, limit);
  }

  async byShowtime(r: Range) {
    const rows = await this.prisma.$queryRaw<{ showtimeId: string; startsAt: Date; status: string; title: string; hall: string; capacity: bigint; sold: bigint; revenue: bigint }[]>`
      SELECT s.id AS "showtimeId", s."startsAt", s.status::text AS status, m.title, h."nameEn" AS hall,
             (SELECT COUNT(*) FROM seats se WHERE se."hallId" = s."hallId" AND se."isActive")::bigint AS capacity,
             (SELECT COUNT(*) FROM booking_seats bs WHERE bs."showtimeId" = s.id AND bs.status = 'SOLD')::bigint AS sold,
             (SELECT COALESCE(SUM(b.total),0) FROM bookings b WHERE b."showtimeId" = s.id AND b.status = 'CONFIRMED')::bigint AS revenue
      FROM showtimes s
      JOIN movies m ON m.id = s."movieId"
      JOIN halls h ON h.id = s."hallId"
      WHERE s."startsAt" >= ${r.from} AND s."startsAt" <= ${r.to}
      ORDER BY s."startsAt" DESC`;
    return rows.map((x) => ({ ...x, capacity: n(x.capacity), sold: n(x.sold), revenue: n(x.revenue), occupancy: pct(n(x.sold), n(x.capacity)) }));
  }

  async payments(r: Range) {
    const rows = await this.prisma.$queryRaw<{ method: string; status: string; count: bigint; amount: bigint }[]>`
      SELECT method::text, status::text, COUNT(*)::bigint AS count, COALESCE(SUM(amount),0)::bigint AS amount
      FROM payments WHERE "createdAt" >= ${r.from} AND "createdAt" <= ${r.to}
      GROUP BY method, status ORDER BY method, status`;
    const items = rows.map((x) => ({ method: x.method, status: x.status, count: n(x.count), amount: n(x.amount) }));
    const successful = items.filter((i) => ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'].includes(i.status));
    const failed = items.filter((i) => i.status === 'FAILED');
    const sum = (arr: typeof items, k: 'count' | 'amount') => arr.reduce((s, i) => s + i[k], 0);
    return {
      items,
      successful: { count: sum(successful, 'count'), amount: sum(successful, 'amount') },
      failed: { count: sum(failed, 'count'), amount: sum(failed, 'amount') },
      successRate: pct(sum(successful, 'count'), sum(successful, 'count') + sum(failed, 'count')),
    };
  }

  /** Ground Floor vs Balcony: tickets, ticket value (seat prices before discounts/fees) and occupancy. */
  async levels(r: Range) {
    const rows = await this.prisma.$queryRaw<{ code: string; nameEn: string; nameAr: string; seats: bigint; showtimes: bigint; sold: bigint; revenue: bigint }[]>`
      WITH st AS (
        SELECT id, "hallId" FROM showtimes WHERE "startsAt" >= ${r.from} AND "startsAt" <= ${r.to} AND status <> 'CANCELLED'
      )
      SELECT l.code, l."nameEn", l."nameAr",
             (SELECT COUNT(*) FROM seats se WHERE se."levelId" = l.id AND se."isActive")::bigint AS seats,
             (SELECT COUNT(*) FROM st WHERE st."hallId" = l."hallId")::bigint AS showtimes,
             (SELECT COUNT(*) FROM booking_seats bs JOIN seats se ON se.id = bs."seatId" JOIN st ON st.id = bs."showtimeId"
                WHERE se."levelId" = l.id AND bs.status = 'SOLD')::bigint AS sold,
             (SELECT COALESCE(SUM(bs.price),0) FROM booking_seats bs JOIN seats se ON se.id = bs."seatId" JOIN st ON st.id = bs."showtimeId"
                WHERE se."levelId" = l.id AND bs.status = 'SOLD')::bigint AS revenue
      FROM hall_levels l
      ORDER BY l."sortOrder"`;
    return rows.map((x) => {
      const capacity = n(x.seats) * n(x.showtimes);
      return { code: x.code, nameEn: x.nameEn, nameAr: x.nameAr, seats: n(x.seats), showtimes: n(x.showtimes), capacity, sold: n(x.sold), revenue: n(x.revenue), occupancy: pct(n(x.sold), capacity) };
    });
  }

  // ───────── Export ─────────

  private async table(type: ReportType, r: Range): Promise<{ title: string; columns: string[]; rows: (string | number)[][] }> {
    switch (type) {
      case 'overview': {
        const o = await this.overview(r);
        return {
          title: 'Sales overview',
          columns: ['Metric', 'Value'],
          rows: [
            ['Bookings', o.bookings],
            ['Tickets sold', o.ticketsSold],
            ['Gross sales (SYP)', o.grossSales],
            ['Discounts (SYP)', o.discounts],
            ['Service fees (SYP)', o.serviceFees],
            ['Tax (SYP)', o.tax],
            ['Collected (SYP)', o.collected],
            ['Refunded (SYP)', o.refunded],
            ['Net revenue (SYP)', o.netRevenue],
            ['Average ticket price (SYP)', o.averageTicketPrice],
            ['Showtimes', o.occupancy.showtimes],
            ['Occupancy (%)', o.occupancy.rate],
          ],
        };
      }
      case 'movies':
        return {
          title: 'Revenue by movie',
          columns: ['Movie', 'Bookings', 'Tickets', 'Revenue (SYP)'],
          rows: (await this.byMovie(r)).map((m) => [m.title, m.bookings, m.tickets, m.revenue]),
        };
      case 'showtimes':
        return {
          title: 'Revenue by showtime',
          columns: ['Start', 'Movie', 'Hall', 'Status', 'Sold', 'Capacity', 'Occupancy (%)', 'Revenue (SYP)'],
          rows: (await this.byShowtime(r)).map((s) => [s.startsAt.toISOString().slice(0, 16).replace('T', ' '), s.title, s.hall, s.status, s.sold, s.capacity, s.occupancy, s.revenue]),
        };
      case 'payments':
        return {
          title: 'Payments (successful vs failed)',
          columns: ['Method', 'Status', 'Count', 'Amount (SYP)'],
          rows: (await this.payments(r)).items.map((p) => [p.method, p.status, p.count, p.amount]),
        };
      case 'levels':
        return {
          title: 'Ground Floor vs Balcony',
          columns: ['Level', 'Seats', 'Showtimes', 'Capacity', 'Sold', 'Occupancy (%)', 'Revenue (SYP)'],
          rows: (await this.levels(r)).map((l) => [l.nameEn, l.seats, l.showtimes, l.capacity, l.sold, l.occupancy, l.revenue]),
        };
    }
  }

  async export(type: ReportType, format: 'xlsx' | 'pdf', r: Range): Promise<{ filename: string; mime: string; buffer: Buffer }> {
    const t = await this.table(type, r);
    const cinema = await this.settings.get('cinema');
    const stamp = `${r.from.toISOString().slice(0, 10)}_${r.to.toISOString().slice(0, 10)}`;
    if (format === 'xlsx') {
      const wb = new ExcelJS.Workbook();
      wb.creator = cinema.nameEn;
      const ws = wb.addWorksheet(t.title.slice(0, 31));
      ws.addRow([`${cinema.nameEn} — ${t.title}`]).font = { bold: true, size: 14 };
      ws.addRow([`Period: ${r.from.toISOString()} → ${r.to.toISOString()}`]);
      ws.addRow([]);
      const header = ws.addRow(t.columns);
      header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      header.eachCell((c) => (c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE50914' } }));
      t.rows.forEach((row) => ws.addRow(row));
      ws.columns.forEach((c) => (c.width = 22));
      const buffer = Buffer.from(await wb.xlsx.writeBuffer());
      return { filename: `report-${type}-${stamp}.xlsx`, mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer };
    }
    const doc = new PDFDocument({ size: 'A4', layout: t.columns.length > 5 ? 'landscape' : 'portrait', margin: 36 });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    const done = new Promise<Buffer>((resolve) => doc.on('end', () => resolve(Buffer.concat(chunks))));
    doc.font('Helvetica-Bold').fontSize(16).fillColor('#e50914').text(`${cinema.nameEn} — ${t.title}`);
    doc.font('Helvetica').fontSize(9).fillColor('#555').text(`Period: ${r.from.toISOString()} → ${r.to.toISOString()}   ·   Generated ${new Date().toISOString()}`);
    doc.moveDown();
    const width = doc.page.width - 72;
    const colW = width / t.columns.length;
    const drawRow = (cells: (string | number)[], bold = false) => {
      if (doc.y > doc.page.height - 60) doc.addPage();
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(9).fillColor('#111');
      cells.forEach((c, i) => doc.text(typeof c === 'number' ? c.toLocaleString('en-US') : String(c), 36 + i * colW, y, { width: colW - 6, ellipsis: true, lineBreak: false }));
      doc.moveTo(36, y + 14).lineTo(36 + width, y + 14).strokeColor('#ddd').lineWidth(0.5).stroke();
      doc.y = y + 18;
    };
    drawRow(t.columns, true);
    t.rows.forEach((row) => drawRow(row));
    doc.end();
    return { filename: `report-${type}-${stamp}.pdf`, mime: 'application/pdf', buffer: await done };
  }
}
