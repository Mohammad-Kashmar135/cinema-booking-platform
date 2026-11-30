import { Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { AppError } from '../../common/errors/app-error';
import { decryptSecret, encryptSecret, isEncryptedSecret } from '../../common/utils/secret-crypto';
import { PrismaService } from '../../prisma/prisma.service';
import { CINEMA_TIMEZONE } from '../../common/utils/format';
import { AuditService } from '../audit-log/audit.service';
import { CURRENCY, DEFAULT_SETTINGS, PlatformSettings, SECRET_SETTINGS_FIELDS, SettingsGroup } from './settings.defaults';
import { validateSettingsGroup } from './settings.validation';

/** Shown in place of a secret's value wherever settings leave the server (API responses, audit log). */
export const SECRET_MASK = '••••••••';

@Injectable()
export class SettingsService {
  private cache?: { value: PlatformSettings; at: number };
  private readonly ttlMs = 5_000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  private secretFieldsOf(group: SettingsGroup): string[] {
    return SECRET_SETTINGS_FIELDS[group] ?? [];
  }

  private encryptionKey(): string {
    const key = this.config.secrets.encryptionKey;
    if (!key || key.length < 16) {
      throw AppError.unavailable('ENCRYPTION_KEY_MISSING', 'SETTINGS_ENCRYPTION_KEY (or BACKUP_ENCRYPTION_KEY) must be configured to store this secret');
    }
    return key;
  }

  /** Decrypts every secret field of a settings group read from storage (best-effort: bad key/blob → empty). */
  private decryptGroup<K extends SettingsGroup>(group: K, value: PlatformSettings[K]): PlatformSettings[K] {
    const fields = this.secretFieldsOf(group);
    if (!fields.length) return value;
    const key = this.config.secrets.encryptionKey;
    const out = { ...(value as object) } as Record<string, unknown>;
    for (const f of fields) {
      const raw = out[f];
      if (typeof raw === 'string' && isEncryptedSecret(raw)) out[f] = key ? decryptSecret(raw, key) : '';
    }
    return out as PlatformSettings[K];
  }

  /** Encrypts every non-empty secret field before a settings group is persisted. */
  private encryptGroup<K extends SettingsGroup>(group: K, value: PlatformSettings[K]): PlatformSettings[K] {
    const fields = this.secretFieldsOf(group);
    if (!fields.length) return value;
    const out = { ...(value as object) } as Record<string, unknown>;
    for (const f of fields) {
      const raw = out[f];
      if (typeof raw === 'string' && raw && !isEncryptedSecret(raw)) out[f] = encryptSecret(raw, this.encryptionKey());
    }
    return out as PlatformSettings[K];
  }

  /** Replaces secret values with a fixed mask (set) or '' (unset) — safe for API responses / UI. */
  maskGroup<K extends SettingsGroup>(group: K, value: PlatformSettings[K]): PlatformSettings[K] {
    const fields = this.secretFieldsOf(group);
    if (!fields.length) return value;
    const out = { ...(value as object) } as Record<string, unknown>;
    for (const f of fields) out[f] = out[f] ? SECRET_MASK : '';
    return out as PlatformSettings[K];
  }

  private redactGroup<K extends SettingsGroup>(group: K, value: PlatformSettings[K]): unknown {
    return this.maskGroup(group, value);
  }

  async getAll(): Promise<PlatformSettings> {
    if (this.cache && Date.now() - this.cache.at < this.ttlMs) return this.cache.value;
    const rows = await this.prisma.setting.findMany();
    const merged = structuredClone(DEFAULT_SETTINGS) as PlatformSettings;
    for (const row of rows) {
      const group = row.key as SettingsGroup;
      if (group in merged && row.value && typeof row.value === 'object') {
        (merged as unknown as Record<string, unknown>)[group] = this.decryptGroup(group, { ...(merged[group] as object), ...(row.value as object) } as never);
      }
    }
    this.cache = { value: merged, at: Date.now() };
    return merged;
  }

  /** All settings with secret fields (SMTP password, SMS tokens) masked — safe to return from the API. */
  async getAllMasked(): Promise<PlatformSettings> {
    const all = await this.getAll();
    const masked = structuredClone(all) as unknown as Record<string, unknown>;
    for (const group of Object.keys(SECRET_SETTINGS_FIELDS) as SettingsGroup[]) {
      masked[group] = this.maskGroup(group, all[group]);
    }
    return masked as unknown as PlatformSettings;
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
    const current = await this.get(group); // decrypted
    const storedRow = await this.prisma.setting.findUnique({ where: { key: group } });
    const storedValue = (storedRow?.value && typeof storedRow.value === 'object' ? storedRow.value : {}) as Record<string, unknown>;
    // A masked placeholder means "leave this secret as it is" — never overwrite it with the mask text itself.
    const cleaned = { ...(patch as object) } as Record<string, unknown>;
    for (const f of this.secretFieldsOf(group)) if (cleaned[f] === SECRET_MASK) delete cleaned[f];
    const next = { ...current, ...cleaned } as PlatformSettings[K];
    validateSettingsGroup(group, next);
    const toStore = this.encryptGroup(group, next); // ciphertext for secret fields
    // Preserve existing ciphertext when a secret was not changed. Besides avoiding unnecessary
    // churn, this makes a masked form round-trip a true no-op for encrypted values.
    const storeRecord = toStore as Record<string, unknown>;
    for (const f of this.secretFieldsOf(group)) {
      if (!(f in cleaned) && typeof storedValue[f] === 'string' && isEncryptedSecret(storedValue[f] as string)) {
        storeRecord[f] = storedValue[f];
      }
    }
    await this.prisma.tx(async (tx) => {
      await tx.setting.upsert({
        where: { key: group },
        create: { key: group, value: toStore as Prisma.InputJsonValue, updatedById: actorId },
        update: { value: toStore as Prisma.InputJsonValue, updatedById: actorId },
      });
      await this.audit.record(
        {
          action: 'settings.update',
          entity: 'Setting',
          entityId: group,
          oldValues: this.redactGroup(group, current) as Record<string, unknown>,
          newValues: this.redactGroup(group, next) as Record<string, unknown>,
          reason,
        },
        tx,
      );
    });
    this.cache = undefined;
    return this.maskGroup(group, next);
  }

  invalidate(): void {
    this.cache = undefined;
  }
}
