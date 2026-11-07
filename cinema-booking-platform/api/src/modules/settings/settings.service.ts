import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { AppError } from '../../common/errors/app-error';
import { PrismaService } from '../../prisma/prisma.service';
import { CINEMA_TIMEZONE } from '../../common/utils/format';
import { AuditService } from '../audit-log/audit.service';
import { CURRENCY, DEFAULT_SETTINGS, PlatformSettings, SettingsGroup } from './settings.defaults';
import { validateSettingsGroup } from './settings.validation';

@Injectable()
export class SettingsService {
  private cache?: { value: PlatformSettings; at: number };
  private readonly ttlMs = 5_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async getAll(): Promise<PlatformSettings> {
    if (this.cache && Date.now() - this.cache.at < this.ttlMs) return this.cache.value;
    const rows = await this.prisma.setting.findMany();
    const merged = structuredClone(DEFAULT_SETTINGS) as PlatformSettings;
    for (const row of rows) {
      const group = row.key as SettingsGroup;
      if (group in merged && row.value && typeof row.value === 'object') {
        (merged as unknown as Record<string, unknown>)[group] = { ...(merged[group] as object), ...(row.value as object) };
      }
    }
    this.cache = { value: merged, at: Date.now() };
    return merged;
  }

  async get<K extends SettingsGroup>(group: K): Promise<PlatformSettings[K]> {
    return (await this.getAll())[group];
  }

  /** Non-sensitive subset safe for anonymous clients. */
  async getPublic() {
    const s = await this.getAll();
    return {
      currency: CURRENCY,
      timezone: CINEMA_TIMEZONE,
      cinema: s.cinema,
      whatsapp: s.whatsapp,
      fees: s.fees,
      booking: {
        holdMinutes: s.booking.holdMinutes,
        inCinemaHoldMinutes: s.booking.inCinemaHoldMinutes,
        maxSeatsPerBooking: s.booking.maxSeatsPerBooking,
        ticketPolicyEn: s.booking.ticketPolicyEn,
        ticketPolicyAr: s.booking.ticketPolicyAr,
      },
    };
  }

  async update<K extends SettingsGroup>(group: K, patch: Partial<PlatformSettings[K]>, actorId: string, reason?: string) {
    if (!(group in DEFAULT_SETTINGS)) throw AppError.badRequest('UNKNOWN_SETTINGS_GROUP', `Unknown settings group: ${group}`);
    const current = await this.get(group);
    const next = { ...current, ...patch } as PlatformSettings[K];
    validateSettingsGroup(group, next);
    await this.prisma.tx(async (tx) => {
      await tx.setting.upsert({
        where: { key: group },
        create: { key: group, value: next as Prisma.InputJsonValue, updatedById: actorId },
        update: { value: next as Prisma.InputJsonValue, updatedById: actorId },
      });
      await this.audit.record(
        { action: 'settings.update', entity: 'Setting', entityId: group, oldValues: current, newValues: next, reason },
        tx,
      );
    });
    this.cache = undefined;
    return next;
  }

  invalidate(): void {
    this.cache = undefined;
  }
}
