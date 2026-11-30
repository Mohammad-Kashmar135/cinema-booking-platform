import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { RequestContext } from '../../common/context/request-context';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { Db, PrismaService } from '../../prisma/prisma.service';
import type { AuditQueryDto } from './audit.dto';

export interface AuditEntry {
  action: string;
  entity: string;
  entityId?: string | null;
  oldValues?: unknown;
  newValues?: unknown;
  reason?: string | null;
  /** Override the ambient actor (e.g. system jobs). */
  actorId?: string | null;
  actorLabel?: string | null;
}

const SENSITIVE_KEYS = /password|secret|token|hash|otp|code$/i;

/** Remove secrets and non-JSON values before persisting snapshots. */
function sanitize(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value ?? null;
  if (depth > 6) return '[depth]';
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map((v) => sanitize(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEYS.test(k) && k !== 'promoCode' ? '[redacted]' : sanitize(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * Append-only audit trail. Records are written inside the caller's transaction when one is
 * supplied so the audit entry commits atomically with the change it describes.
 * The table itself rejects UPDATE/DELETE/TRUNCATE via database triggers.
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry, db: Db = this.prisma): Promise<void> {
    const ctx = RequestContext.get();
    const actorId = entry.actorId !== undefined ? entry.actorId : (ctx?.user?.id ?? null);
    await db.auditLog.create({
      data: {
        actorId,
        actorLabel: entry.actorLabel ?? ctx?.user?.email ?? ctx?.user?.phone ?? (actorId ? null : 'system'),
        action: entry.action,
        entity: entry.entity,
        entityId: entry.entityId ?? null,
        oldValues: entry.oldValues === undefined ? Prisma.JsonNull : (sanitize(entry.oldValues) as Prisma.InputJsonValue),
        newValues: entry.newValues === undefined ? Prisma.JsonNull : (sanitize(entry.newValues) as Prisma.InputJsonValue),
        reason: entry.reason ?? null,
        ip: ctx?.ip ?? null,
        device: [ctx?.deviceId, ctx?.userAgent].filter(Boolean).join(' | ').slice(0, 400) || null,
      },
    });
  }

  /** Fire-and-forget variant for non-transactional paths; failures are logged, never swallowed silently. */
  recordAsync(entry: AuditEntry): void {
    this.record(entry).catch((err) => this.logger.error({ msg: 'audit write failed', action: entry.action, err: String(err) }));
  }

  async list(q: AuditQueryDto) {
    const where: Prisma.AuditLogWhereInput = {
      entity: q.entity || undefined,
      entityId: q.entityId || undefined,
      actorId: q.actorId || undefined,
      action: q.action ? { contains: q.action } : undefined,
      createdAt: q.from || q.to ? { gte: q.from ? new Date(q.from) : undefined, lte: q.to ? new Date(q.to) : undefined } : undefined,
    };
    const [rows, total] = await this.prisma.$transaction([
      this.prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        ...skipTake(q),
        include: { actor: { select: { id: true, name: true, email: true } } },
      }),
      this.prisma.auditLog.count({ where }),
    ]);
    return paginate(
      rows.map((r) => ({ ...r, id: r.id.toString() })),
      total,
      q,
    );
  }
}
