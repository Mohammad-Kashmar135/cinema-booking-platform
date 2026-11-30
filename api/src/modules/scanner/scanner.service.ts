import { Injectable } from '@nestjs/common';
import { Prisma, ScanResult } from '@prisma/client';
import { PERMISSIONS } from '../../common/constants/rbac';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import type { AuthUser } from '../../common/types/auth-user';
import { cinemaDay } from '../../common/utils/format';

/** Tickets are admitted from this many minutes before the start until the showtime ends. */
export const ADMISSION_OPENS_MINUTES = 180;

export function withinAdmissionWindow(startsAt: Date, endsAt: Date, now = new Date()): boolean {
  return now.getTime() >= startsAt.getTime() - ADMISSION_OPENS_MINUTES * 60_000 && now <= endsAt;
}
import { PrismaService } from '../../prisma/prisma.service';
import { hasPermission } from '../auth/user-context.service';
import { parseQrPayload, presentTicket, ticketInclude, TicketWithDetails } from '../tickets/tickets.service';

export interface ScanResponse {
  result: ScanResult;
  ticket?: ReturnType<typeof presentTicket>;
  booking?: { id: string; bookingNumber: string; customerName: string; seats: string[]; paymentMethod: string | null };
  previousUse?: { usedAt: Date | null; deviceId: string | null; employee?: string | null };
  scannedAt: Date;
  clientScanId?: string;
}

export interface OfflineScan {
  clientScanId: string;
  payload: string;
  scannedAt: string;
}

@Injectable()
export class ScannerService {
  constructor(private readonly prisma: PrismaService) {}

  private async load(token: string) {
    return this.prisma.ticket.findUnique({
      where: { token },
      include: {
        ...ticketInclude,
        usedBy: { select: { name: true } },
        booking: {
          include: {
            ...ticketInclude.booking.include,
            seats: { where: { status: 'SOLD' } },
            payments: { where: { status: 'SUCCEEDED' }, orderBy: { createdAt: 'desc' }, take: 1, select: { method: true } },
          },
        },
      },
    });
  }

  private present(t: TicketWithDetails & { booking: { userId: string | null; seats: { seatLabel: string }[]; payments: { method: string }[] } }) {
    return {
      ticket: presentTicket(t),
      booking: {
        id: t.booking.id,
        bookingNumber: t.booking.bookingNumber,
        // Box-office sales without a linked customer account are shown as walk-ins.
        customerName: t.booking.userId ? t.booking.customerName : t.booking.customerName || 'Walk-in',
        seats: t.booking.seats.map((s) => s.seatLabel),
        paymentMethod: t.booking.payments[0]?.method ?? null,
      },
    };
  }

  /**
   * Online scan: the VALID → USED transition is a single conditional UPDATE, so two devices
   * scanning the same ticket at the same instant cannot both admit it.
   */
  async scan(staff: AuthUser, payload: string, deviceId: string, clientScanId?: string): Promise<ScanResponse> {
    const now = new Date();
    if (clientScanId) {
      const prior = await this.prisma.scanLog.findUnique({ where: { clientScanId } });
      if (prior) return { result: prior.result, scannedAt: prior.scannedAt, clientScanId };
    }
    const token = parseQrPayload(payload);
    const ticket = token ? await this.load(token) : null;
    if (!ticket) {
      await this.log({ staff, deviceId, result: 'INVALID', scannedAt: now, clientScanId, note: 'Unknown QR code' });
      return { result: 'INVALID', scannedAt: now, clientScanId };
    }
    const details = this.present(ticket);
    let result: ScanResult;
    if (ticket.status === 'CANCELLED' || ticket.booking.status !== 'CONFIRMED') {
      result = 'CANCELLED';
    } else if (!withinAdmissionWindow(ticket.booking.showtime.startsAt, ticket.booking.showtime.endsAt, now)) {
      result = 'NOT_TODAY'; // outside the admission window — the ticket is NOT consumed
    } else {
      const res = await this.prisma.ticket.updateMany({
        where: { id: ticket.id, status: 'VALID' },
        data: { status: 'USED', usedAt: now, usedById: staff.id, usedDeviceId: deviceId },
      });
      result = res.count === 1 ? 'VALID' : 'ALREADY_USED';
    }
    await this.log({ staff, deviceId, result, scannedAt: now, clientScanId, ticketId: ticket.id, bookingId: ticket.bookingId });
    const fresh = result === 'ALREADY_USED' ? await this.prisma.ticket.findUnique({ where: { id: ticket.id }, include: { usedBy: { select: { name: true } } } }) : null;
    return {
      result,
      ...details,
      ticket: { ...details.ticket, status: result === 'VALID' ? 'USED' : details.ticket.status },
      previousUse: fresh ? { usedAt: fresh.usedAt, deviceId: fresh.usedDeviceId, employee: fresh.usedBy?.name } : undefined,
      scannedAt: now,
      clientScanId,
    };
  }

  /**
   * Offline queue synchronisation. Scans are replayed in the order they happened. A ticket that was
   * already admitted elsewhere is reported as OFFLINE_CONFLICT (possible QR reuse across devices).
   * Each clientScanId is processed once (idempotent retries).
   */
  async sync(staff: AuthUser, deviceId: string, scans: OfflineScan[]) {
    const ordered = [...scans].sort((a, b) => new Date(a.scannedAt).getTime() - new Date(b.scannedAt).getTime());
    const results: (ScanResponse & { conflict: boolean })[] = [];
    for (const s of ordered) {
      const prior = await this.prisma.scanLog.findUnique({ where: { clientScanId: s.clientScanId } });
      if (prior) {
        results.push({ result: prior.result, scannedAt: prior.scannedAt, clientScanId: s.clientScanId, conflict: prior.result === 'OFFLINE_CONFLICT' });
        continue;
      }
      const scannedAt = new Date(s.scannedAt);
      const safeAt = Number.isNaN(scannedAt.getTime()) || scannedAt > new Date() ? new Date() : scannedAt;
      const token = parseQrPayload(s.payload);
      const ticket = token ? await this.load(token) : null;
      if (!ticket) {
        await this.log({ staff, deviceId, result: 'INVALID', scannedAt: safeAt, clientScanId: s.clientScanId, offline: true });
        results.push({ result: 'INVALID', scannedAt: safeAt, clientScanId: s.clientScanId, conflict: false });
        continue;
      }
      let result: ScanResult;
      let note: string | undefined;
      if (ticket.status === 'CANCELLED' || ticket.booking.status !== 'CONFIRMED') result = 'CANCELLED';
      else {
        const res = await this.prisma.ticket.updateMany({
          where: { id: ticket.id, status: 'VALID' },
          data: { status: 'USED', usedAt: safeAt, usedById: staff.id, usedDeviceId: deviceId },
        });
        if (res.count === 1) result = 'VALID';
        else {
          const current = await this.prisma.ticket.findUniqueOrThrow({ where: { id: ticket.id } });
          const sameDevice = current.usedDeviceId === deviceId;
          result = sameDevice ? 'ALREADY_USED' : 'OFFLINE_CONFLICT';
          note = sameDevice ? undefined : `Already admitted by device ${current.usedDeviceId ?? 'unknown'} at ${current.usedAt?.toISOString()}`;
        }
      }
      await this.log({ staff, deviceId, result, scannedAt: safeAt, clientScanId: s.clientScanId, ticketId: ticket.id, bookingId: ticket.bookingId, offline: true, note });
      results.push({ result, ...this.present(ticket), scannedAt: safeAt, clientScanId: s.clientScanId, conflict: result === 'OFFLINE_CONFLICT' });
    }
    return { processed: results.length, conflicts: results.filter((r) => r.conflict).length, results };
  }

  /**
   * Offline manifest for showtimes running now or starting in the next 24 hours: SHA-256 hashes
   * of ticket tokens plus display data, so a device can validate scans without connectivity
   * (raw tokens are never shipped to devices).
   */
  async manifest() {
    const now = new Date();
    const tickets = await this.prisma.ticket.findMany({
      where: { booking: { status: 'CONFIRMED', showtime: { endsAt: { gte: now }, startsAt: { lte: new Date(now.getTime() + 86_400_000) }, status: 'SCHEDULED' } } },
      include: ticketInclude,
    });
    return {
      day: cinemaDay(now),
      generatedAt: now,
      admissionOpensMinutes: ADMISSION_OPENS_MINUTES,
      tickets: tickets.map((t) => {
        const p = presentTicket(t);
        return {
          hash: t.tokenHash,
          id: t.id,
          status: t.status,
          bookingNumber: p.bookingNumber,
          movie: p.movie.title,
          movieAr: p.movie.titleAr,
          startsAt: p.showtime.startsAt,
          endsAt: p.showtime.endsAt,
          hall: p.hall,
          level: p.level,
          row: p.row.code,
          seat: p.seat,
        };
      }),
    };
  }

  async logs(user: AuthUser, q: { page: number; pageSize: number; result?: ScanResult; deviceId?: string }) {
    const all = hasPermission(user, PERMISSIONS.BOOKINGS_VIEW);
    const where: Prisma.ScanLogWhereInput = { employeeId: all ? undefined : user.id, result: q.result, deviceId: q.deviceId };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.scanLog.findMany({
        where,
        orderBy: { scannedAt: 'desc' },
        ...skipTake(q),
        include: { employee: { select: { name: true } }, ticket: { select: { bookingSeat: { select: { seatLabel: true } }, booking: { select: { bookingNumber: true } } } } },
      }),
      this.prisma.scanLog.count({ where }),
    ]);
    return paginate(items, total, q);
  }

  private async log(e: {
    staff: AuthUser;
    deviceId: string;
    result: ScanResult;
    scannedAt: Date;
    clientScanId?: string;
    ticketId?: string;
    bookingId?: string;
    offline?: boolean;
    note?: string;
  }) {
    try {
      await this.prisma.scanLog.create({
        data: {
          employeeId: e.staff.id,
          deviceId: e.deviceId,
          result: e.result,
          scannedAt: e.scannedAt,
          clientScanId: e.clientScanId,
          ticketId: e.ticketId,
          bookingId: e.bookingId,
          offline: e.offline ?? false,
          note: e.note,
        },
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        throw AppError.conflict('DUPLICATE_SCAN_ID', 'This scan was already recorded');
      }
      throw err;
    }
  }
}
