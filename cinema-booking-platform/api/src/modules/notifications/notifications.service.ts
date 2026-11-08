import { Inject, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { NotificationChannel, NotificationType, Prisma } from '@prisma/client';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { paginate, skipTake } from '../../common/dto/pagination.dto';
import { AppError } from '../../common/errors/app-error';
import { formatDateTime } from '../../common/utils/format';
import { MailAttachment, MailService } from '../../infrastructure/messaging/mail.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit-log/audit.service';
import { SettingsService } from '../settings/settings.service';
import { DEFAULT_CHANNELS, DEFAULT_TEMPLATES, SAMPLE_VARS, TEMPLATE_VARIABLES } from './notification.defaults';
import { emailLayout, escapeHtml, renderTemplate } from './template-renderer';

type Vars = Record<string, string | number | undefined>;
type TemplatedType = keyof typeof DEFAULT_TEMPLATES;

export interface NotifyInput {
  type: TemplatedType;
  userId?: string | null;
  /** Explicit email recipient (walk-in customers have no account). */
  email?: string | null;
  lang?: 'ar' | 'en';
  vars: Vars;
  data?: Record<string, unknown>;
  attachments?: MailAttachment[];
  /** Prevents duplicate sends (e.g. one reminder per booking). */
  dedupeKey?: string;
  link?: string;
}

@Injectable()
export class NotificationsService implements OnModuleInit {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.ensureDefaults();
  }

  /** Creates any missing template/config rows; never overwrites edits. */
  async ensureDefaults(): Promise<void> {
    for (const type of Object.keys(DEFAULT_CHANNELS) as NotificationType[]) {
      await this.prisma.notificationTypeConfig.upsert({
        where: { type },
        create: { type, enabled: true, channels: DEFAULT_CHANNELS[type] },
        update: {},
      });
    }
    for (const [type, t] of Object.entries(DEFAULT_TEMPLATES) as [TemplatedType, (typeof DEFAULT_TEMPLATES)[TemplatedType]][]) {
      for (const channel of ['EMAIL', 'IN_APP'] as NotificationChannel[]) {
        await this.prisma.notificationTemplate.upsert({
          where: { type_channel: { type, channel } },
          create: { type, channel, ...t },
          update: {},
        });
      }
    }
  }

  private async render(type: TemplatedType, channel: NotificationChannel, lang: 'ar' | 'en', vars: Vars, html: boolean) {
    const tpl =
      (await this.prisma.notificationTemplate.findUnique({ where: { type_channel: { type, channel } } })) ??
      ({ ...DEFAULT_TEMPLATES[type] } as { subjectEn: string; subjectAr: string; bodyEn: string; bodyAr: string });
    const subject = renderTemplate(lang === 'ar' ? tpl.subjectAr : tpl.subjectEn, vars);
    const body = renderTemplate(lang === 'ar' ? tpl.bodyAr : tpl.bodyEn, vars, html);
    return { subject, body };
  }

  private async log(
    type: NotificationType,
    channel: NotificationChannel,
    recipient: string,
    subject: string | null,
    status: 'SENT' | 'FAILED' | 'SKIPPED',
    opts: { error?: string; userId?: string | null; dedupeKey?: string },
  ) {
    try {
      await this.prisma.notificationDelivery.create({
        data: { type, channel, recipient, subject, status, error: opts.error, userId: opts.userId ?? undefined, dedupeKey: opts.dedupeKey },
      });
    } catch (err) {
      if (!(err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')) throw err;
    }
  }

  /** Dispatches one event to its enabled channels. Never throws: delivery problems are logged. */
  async notify(input: NotifyInput): Promise<void> {
    try {
      if (input.dedupeKey) {
        const seen = await this.prisma.notificationDelivery.findFirst({ where: { dedupeKey: { startsWith: `${input.dedupeKey}:` } } });
        if (seen) return;
      }
      const cfg = await this.prisma.notificationTypeConfig.findUnique({ where: { type: input.type } });
      const user = input.userId
        ? await this.prisma.user.findUnique({ where: { id: input.userId }, select: { id: true, name: true, email: true, preferredLanguage: true, status: true } })
        : null;
      if (user && user.status !== 'ACTIVE') return;
      const lang = input.lang ?? user?.preferredLanguage ?? 'ar';
      const cinema = await this.settings.get('cinema');
      const vars: Vars = { name: user?.name ?? '', cinema: lang === 'ar' ? cinema.nameAr : cinema.nameEn, link: input.link ?? this.config.appUrl, ...input.vars };
      const recipientLabel = user?.email ?? input.email ?? user?.id ?? 'unknown';

      if (!cfg?.enabled) {
        await this.log(input.type, 'IN_APP', recipientLabel, null, 'SKIPPED', { error: 'type disabled', userId: user?.id });
        return;
      }

      if (cfg.channels.includes('IN_APP') && user) {
        const { subject, body } = await this.render(input.type, 'IN_APP', lang, vars, false);
        await this.prisma.notification.create({
          data: { userId: user.id, type: input.type, title: subject, body, data: (input.data ?? {}) as Prisma.InputJsonValue },
        });
        await this.log(input.type, 'IN_APP', user.id, subject, 'SENT', { userId: user.id, dedupeKey: input.dedupeKey ? `${input.dedupeKey}:IN_APP` : undefined });
      }

      const email = user?.email ?? input.email;
      if (cfg.channels.includes('EMAIL') && email) {
        const { subject, body } = await this.render(input.type, 'EMAIL', lang, vars, true);
        const html = emailLayout({ lang, title: subject, bodyHtml: `<p>${body}</p>`, cinema: String(vars.cinema), link: String(vars.link) });
        const result = await this.mail.send({ to: email, subject, html, attachments: input.attachments });
        await this.log(input.type, 'EMAIL', email, subject, result.delivered ? 'SENT' : 'FAILED', {
          error: result.error,
          userId: user?.id,
          dedupeKey: input.dedupeKey ? `${input.dedupeKey}:EMAIL` : undefined,
        });
      }
    } catch (err) {
      this.logger.error({ msg: 'notification dispatch failed', type: input.type, err: String(err) });
    }
  }

  /** In-app (and optionally email) broadcast to all active customers, processed in the background. */
  broadcastToCustomers(type: TemplatedType, vars: Vars, data?: Record<string, unknown>): void {
    void (async () => {
      const pageSize = 500;
      let cursor: string | undefined;
      for (;;) {
        const users = await this.prisma.user.findMany({
          where: { status: 'ACTIVE', roles: { some: { role: { code: 'CUSTOMER' } } } },
          select: { id: true },
          take: pageSize,
          ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
          orderBy: { id: 'asc' },
        });
        if (!users.length) break;
        for (const u of users) await this.notify({ type, userId: u.id, vars, data });
        cursor = users[users.length - 1].id;
        if (users.length < pageSize) break;
      }
    })().catch((err) => this.logger.error({ msg: 'broadcast failed', type, err: String(err) }));
  }

  // ───────── Seat availability alerts ─────────

  async subscribeSeatAlert(userId: string, showtimeId: string) {
    const st = await this.prisma.showtime.findUnique({ where: { id: showtimeId } });
    if (!st || st.status !== 'SCHEDULED') throw AppError.notFound('SHOWTIME_NOT_FOUND', 'Showtime not found');
    return this.prisma.seatAlert.upsert({
      where: { userId_showtimeId: { userId, showtimeId } },
      create: { userId, showtimeId },
      update: { notifiedAt: null },
    });
  }

  async unsubscribeSeatAlert(userId: string, showtimeId: string) {
    await this.prisma.seatAlert.deleteMany({ where: { userId, showtimeId } });
    return { success: true };
  }

  /** Called whenever seats return to the pool (hold expiry, cancellation). */
  async seatsReleased(showtimeId: string): Promise<void> {
    const alerts = await this.prisma.seatAlert.findMany({
      where: { showtimeId, notifiedAt: null },
      include: { showtime: { include: { movie: true } } },
      take: 200,
    });
    for (const a of alerts) {
      const claimed = await this.prisma.seatAlert.updateMany({ where: { id: a.id, notifiedAt: null }, data: { notifiedAt: new Date() } });
      if (claimed.count !== 1) continue;
      const user = await this.prisma.user.findUnique({ where: { id: a.userId }, select: { preferredLanguage: true } });
      const lang = user?.preferredLanguage ?? 'ar';
      await this.notify({
        type: 'SEAT_AVAILABLE',
        userId: a.userId,
        vars: {
          movie: lang === 'ar' ? (a.showtime.movie.titleAr ?? a.showtime.movie.title) : a.showtime.movie.title,
          showtime: formatDateTime(a.showtime.startsAt, lang),
        },
        data: { showtimeId },
        link: `${this.config.appUrl}/showtimes/${showtimeId}`,
      });
    }
  }

  // ───────── Showtime reminders (scheduled) ─────────

  @Interval('showtime-reminders', 5 * 60_000)
  async reminderJob(): Promise<void> {
    if (!this.config.jobsEnabled) return;
    await this.sendDueReminders().catch((err) => this.logger.error({ msg: 'reminder job failed', err: String(err) }));
  }

  async sendDueReminders(now = new Date()): Promise<number> {
    const { reminderHoursBefore } = await this.settings.get('notifications');
    const horizon = new Date(now.getTime() + reminderHoursBefore * 3_600_000);
    const bookings = await this.prisma.booking.findMany({
      where: { status: 'CONFIRMED', userId: { not: null }, showtime: { status: 'SCHEDULED', startsAt: { gt: now, lte: horizon } } },
      include: { showtime: { include: { movie: true, hall: true } }, seats: { where: { status: 'SOLD' } }, user: { select: { preferredLanguage: true } } },
      take: 500,
    });
    let sent = 0;
    for (const b of bookings) {
      const lang = b.user?.preferredLanguage ?? 'ar';
      const key = `reminder:${b.id}`;
      const exists = await this.prisma.notificationDelivery.findFirst({ where: { dedupeKey: { startsWith: `${key}:` } } });
      if (exists) continue;
      await this.notify({
        type: 'SHOWTIME_REMINDER',
        userId: b.userId,
        dedupeKey: key,
        vars: {
          bookingNumber: b.bookingNumber,
          movie: lang === 'ar' ? (b.showtime.movie.titleAr ?? b.showtime.movie.title) : b.showtime.movie.title,
          showtime: formatDateTime(b.showtime.startsAt, lang),
          hall: lang === 'ar' ? b.showtime.hall.nameAr : b.showtime.hall.nameEn,
          seats: b.seats.map((s) => s.seatLabel).join(', '),
          hours: reminderHoursBefore,
        },
        data: { bookingId: b.id },
        link: `${this.config.appUrl}/account/bookings/${b.id}`,
      });
      sent++;
    }
    return sent;
  }

  // ───────── Customer inbox ─────────

  async inbox(userId: string, q: { page: number; pageSize: number }) {
    const where = { userId };
    const [items, total, unread] = await this.prisma.$transaction([
      this.prisma.notification.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.prisma.notification.count({ where }),
      this.prisma.notification.count({ where: { userId, readAt: null } }),
    ]);
    return { ...paginate(items, total, q), unread };
  }

  async markRead(userId: string, id: string) {
    await this.prisma.notification.updateMany({ where: { id, userId, readAt: null }, data: { readAt: new Date() } });
    return { success: true };
  }

  async markAllRead(userId: string) {
    const res = await this.prisma.notification.updateMany({ where: { userId, readAt: null }, data: { readAt: new Date() } });
    return { updated: res.count };
  }

  async remove(userId: string, id: string) {
    await this.prisma.notification.deleteMany({ where: { id, userId } });
    return { success: true };
  }

  // ───────── Super Admin management ─────────

  async listTemplates() {
    const [templates, configs] = await Promise.all([
      this.prisma.notificationTemplate.findMany({ orderBy: [{ type: 'asc' }, { channel: 'asc' }] }),
      this.prisma.notificationTypeConfig.findMany({ orderBy: { type: 'asc' } }),
    ]);
    return { templates, configs, variables: TEMPLATE_VARIABLES, smtpConfigured: await this.mail.isConfigured() };
  }

  async updateTemplate(
    type: TemplatedType,
    channel: NotificationChannel,
    dto: { subjectEn?: string; subjectAr?: string; bodyEn?: string; bodyAr?: string },
  ) {
    const before = await this.prisma.notificationTemplate.findUnique({ where: { type_channel: { type, channel } } });
    if (!before) throw AppError.notFound('TEMPLATE_NOT_FOUND', 'Template not found');
    return this.prisma.tx(async (tx) => {
      const updated = await tx.notificationTemplate.update({ where: { id: before.id }, data: dto });
      await this.audit.record({ action: 'notification.template_update', entity: 'NotificationTemplate', entityId: `${type}:${channel}`, oldValues: before, newValues: updated }, tx);
      return updated;
    });
  }

  async restoreDefaults(type?: TemplatedType) {
    const types = type ? [type] : (Object.keys(DEFAULT_TEMPLATES) as TemplatedType[]);
    await this.prisma.tx(async (tx) => {
      for (const t of types) {
        await tx.notificationTemplate.updateMany({ where: { type: t }, data: { ...DEFAULT_TEMPLATES[t] } });
      }
      await this.audit.record({ action: 'notification.template_restore', entity: 'NotificationTemplate', entityId: type ?? 'ALL' }, tx);
    });
    return this.listTemplates();
  }

  async updateConfig(type: NotificationType, dto: { enabled?: boolean; channels?: NotificationChannel[] }) {
    const before = await this.prisma.notificationTypeConfig.findUniqueOrThrow({ where: { type } });
    return this.prisma.tx(async (tx) => {
      const updated = await tx.notificationTypeConfig.update({ where: { type }, data: dto });
      await this.audit.record({ action: 'notification.config_update', entity: 'NotificationTypeConfig', entityId: type, oldValues: before, newValues: updated }, tx);
      return updated;
    });
  }

  async preview(type: TemplatedType, channel: NotificationChannel, lang: 'ar' | 'en', draft?: { subject?: string; body?: string }) {
    const vars = { ...SAMPLE_VARS };
    let subject: string;
    let body: string;
    if (draft?.body || draft?.subject) {
      subject = renderTemplate(draft.subject ?? '', vars);
      body = renderTemplate(draft.body ?? '', vars, true);
    } else {
      ({ subject, body } = await this.render(type, channel, lang, vars, true));
    }
    const html = channel === 'EMAIL' ? emailLayout({ lang, title: subject, bodyHtml: `<p>${body}</p>`, cinema: vars.cinema, link: vars.link }) : `<p>${body}</p>`;
    return { subject, html, text: body.replace(/<[^>]+>/g, '') };
  }

  async sendTest(type: TemplatedType, lang: 'ar' | 'en', to: string) {
    const { subject, html } = await this.preview(type, 'EMAIL', lang);
    const result = await this.mail.send({ to, subject: `[TEST] ${subject}`, html });
    await this.log(type, 'EMAIL', to, `[TEST] ${subject}`, result.delivered ? 'SENT' : 'FAILED', { error: result.error });
    this.audit.recordAsync({ action: 'notification.send_test', entity: 'NotificationTemplate', entityId: type, newValues: { to, delivered: result.delivered } });
    return { delivered: result.delivered, mock: result.mock, error: result.error ? escapeHtml(result.error) : undefined };
  }

  async deliveries(q: { page: number; pageSize: number; type?: NotificationType; status?: 'SENT' | 'FAILED' | 'SKIPPED'; search?: string }) {
    const where: Prisma.NotificationDeliveryWhereInput = {
      type: q.type,
      status: q.status,
      recipient: q.search ? { contains: q.search, mode: 'insensitive' } : undefined,
    };
    const [items, total] = await this.prisma.$transaction([
      this.prisma.notificationDelivery.findMany({ where, orderBy: { createdAt: 'desc' }, ...skipTake(q) }),
      this.prisma.notificationDelivery.count({ where }),
    ]);
    return paginate(items, total, q);
  }
}
