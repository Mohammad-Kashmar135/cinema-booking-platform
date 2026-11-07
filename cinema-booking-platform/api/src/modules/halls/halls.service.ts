import { Injectable } from '@nestjs/common';
import { AppError } from '../../common/errors/app-error';
import { PrismaService, Tx } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { NotificationsService } from '../notifications/notifications.service';
import { BlockSeatsDto, CreateHallDto, UpdateHallDto } from './halls.dto';
import { expandLayout, LevelSpec } from './layout';

@Injectable()
export class HallsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notifications: NotificationsService,
  ) {}

  list(includeInactive = false) {
    return this.prisma.hall.findMany({
      where: includeInactive ? undefined : { isActive: true },
      orderBy: { createdAt: 'asc' },
      include: {
        levels: { orderBy: { sortOrder: 'asc' }, include: { sections: { orderBy: { sortOrder: 'asc' }, include: { _count: { select: { seats: true } } } } } },
        _count: { select: { seats: true } },
      },
    });
  }

  /** Full layout: levels → sections → seats, plus seats blocked for all showtimes. */
  async layout(hallId: string) {
    const hall = await this.prisma.hall.findUnique({
      where: { id: hallId },
      include: {
        levels: {
          orderBy: { sortOrder: 'asc' },
          include: {
            sections: {
              orderBy: { sortOrder: 'asc' },
              include: { seats: { orderBy: { sortOrder: 'asc' }, include: { blocks: { where: { showtimeId: null } } } } },
            },
          },
        },
      },
    });
    if (!hall) throw AppError.notFound('HALL_NOT_FOUND', 'Hall not found');
    return {
      ...hall,
      levels: hall.levels.map((l) => ({
        ...l,
        sections: l.sections.map((s) => ({
          ...s,
          seats: s.seats.map(({ blocks, ...seat }) => ({ ...seat, globallyBlocked: blocks.length > 0, blockReason: blocks[0]?.reason ?? null })),
        })),
      })),
    };
  }

  /** Creates a hall and its whole seat map in one transaction (multi-hall ready). */
  async createHall(dto: CreateHallDto, tx?: Tx) {
    const run = async (db: Tx) => {
      const hall = await db.hall.create({ data: { code: dto.code, nameEn: dto.nameEn, nameAr: dto.nameAr } });
      await this.createLayout(db, hall.id, dto.levels);
      await this.audit.record({ action: 'hall.create', entity: 'Hall', entityId: hall.id, newValues: dto }, db);
      return hall;
    };
    const hall = tx ? await run(tx) : await this.prisma.tx(run);
    return tx ? hall : this.layout(hall.id);
  }

  async createLayout(db: Tx, hallId: string, levels: LevelSpec[]) {
    for (const level of expandLayout(levels)) {
      const lv = await db.hallLevel.create({ data: { hallId, code: level.code, nameEn: level.nameEn, nameAr: level.nameAr, sortOrder: level.sortOrder } });
      for (const section of level.sections) {
        const sec = await db.hallSection.create({
          data: { levelId: lv.id, code: section.code, nameEn: section.nameEn, nameAr: section.nameAr, sortOrder: section.sortOrder },
        });
        await db.seat.createMany({
          data: section.seats.map((s) => ({ hallId, levelId: lv.id, sectionId: sec.id, label: s.label, number: s.number, sortOrder: s.sortOrder })),
        });
      }
    }
  }

  async updateHall(id: string, dto: UpdateHallDto) {
    return this.prisma.tx(async (tx) => {
      const before = await tx.hall.findUnique({ where: { id } });
      if (!before) throw AppError.notFound('HALL_NOT_FOUND', 'Hall not found');
      const hall = await tx.hall.update({ where: { id }, data: dto });
      await this.audit.record({ action: 'hall.update', entity: 'Hall', entityId: id, oldValues: before, newValues: hall }, tx);
      return hall;
    });
  }

  async setSeatActive(hallId: string, seatId: string, isActive: boolean) {
    return this.prisma.tx(async (tx) => {
      const seat = await tx.seat.findFirst({ where: { id: seatId, hallId } });
      if (!seat) throw AppError.notFound('SEAT_NOT_FOUND', 'Seat not found');
      const updated = await tx.seat.update({ where: { id: seatId }, data: { isActive } });
      await this.audit.record({ action: 'seat.set_active', entity: 'Seat', entityId: seatId, oldValues: { isActive: seat.isActive }, newValues: { isActive } }, tx);
      return updated;
    });
  }

  listBlocks(showtimeId?: string) {
    return this.prisma.seatBlock.findMany({
      where: showtimeId ? { OR: [{ showtimeId }, { showtimeId: null }] } : undefined,
      orderBy: { createdAt: 'desc' },
      include: { seat: { select: { label: true, hallId: true } }, createdBy: { select: { name: true } } },
    });
  }

  /**
   * Blocks seats for one showtime, or for all showtimes when `allShowtimes` is explicitly true.
   * A per-showtime block is refused when the seat is already held/sold for that showtime.
   */
  async blockSeats(dto: BlockSeatsDto, actorId: string) {
    if (!dto.showtimeId && !dto.allShowtimes) {
      throw AppError.badRequest('BLOCK_SCOPE_REQUIRED', 'Specify a showtime or explicitly request all showtimes');
    }
    const showtimeId = dto.allShowtimes ? null : dto.showtimeId!;
    return this.prisma.tx(async (tx) => {
      const seats = await tx.seat.findMany({ where: { id: { in: dto.seatIds } } });
      if (seats.length !== dto.seatIds.length) throw AppError.badRequest('SEAT_NOT_FOUND', 'One or more seats were not found');
      if (showtimeId) {
        const st = await tx.showtime.findUnique({ where: { id: showtimeId } });
        if (!st) throw AppError.notFound('SHOWTIME_NOT_FOUND', 'Showtime not found');
        if (seats.some((s) => s.hallId !== st.hallId)) throw AppError.badRequest('SEAT_HALL_MISMATCH', 'Seats do not belong to the showtime hall');
        const taken = await tx.bookingSeat.findMany({ where: { showtimeId, seatId: { in: dto.seatIds }, status: { in: ['HELD', 'SOLD'] } } });
        if (taken.length) {
          throw AppError.conflict('SEAT_ALREADY_BOOKED', 'Some seats are already held or sold for this showtime', { seats: taken.map((t) => t.seatLabel) });
        }
      }
      const existing = await tx.seatBlock.findMany({ where: { seatId: { in: dto.seatIds }, showtimeId } });
      const toCreate = dto.seatIds.filter((id) => !existing.some((e) => e.seatId === id));
      if (toCreate.length) {
        await tx.seatBlock.createMany({ data: toCreate.map((seatId) => ({ seatId, showtimeId, reason: dto.reason, createdById: actorId })) });
      }
      // Informational: how many already-sold future seats a global block will not affect.
      const affectedSold = showtimeId
        ? 0
        : await tx.bookingSeat.count({ where: { seatId: { in: dto.seatIds }, status: 'SOLD', showtime: { startsAt: { gt: new Date() } } } });
      await this.audit.record(
        { action: 'seat.block', entity: 'SeatBlock', entityId: showtimeId ?? 'ALL', newValues: { seats: seats.map((s) => s.label), showtimeId, reason: dto.reason } },
        tx,
      );
      return { blocked: toCreate.length, alreadyBlocked: existing.length, affectedSoldSeats: affectedSold };
    });
  }

  async unblock(blockId: string) {
    const block = await this.prisma.seatBlock.findUnique({ where: { id: blockId }, include: { seat: true } });
    if (!block) throw AppError.notFound('BLOCK_NOT_FOUND', 'Seat block not found');
    await this.prisma.tx(async (tx) => {
      await tx.seatBlock.delete({ where: { id: blockId } });
      await this.audit.record({ action: 'seat.unblock', entity: 'SeatBlock', entityId: blockId, oldValues: { seat: block.seat.label, showtimeId: block.showtimeId, reason: block.reason } }, tx);
    });
    if (block.showtimeId) await this.notifications.seatsReleased(block.showtimeId);
    return { success: true };
  }
}
