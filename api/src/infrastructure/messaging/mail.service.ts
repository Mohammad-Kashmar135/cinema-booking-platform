import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { SettingsService } from '../../modules/settings/settings.service';
import { MockOutbox } from './mock-outbox';

export interface MailAttachment {
  filename: string;
  content: Buffer;
  contentType?: string;
}

export interface MailMessage {
  to: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: MailAttachment[];
}

export interface DeliveryResult {
  delivered: boolean;
  mock: boolean;
  error?: string;
}

interface ActiveSmtp {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
  from: string;
}

/**
 * SMTP delivery. Settings come from the Super Admin "Communications" settings (encrypted at
 * rest); the SMTP_* environment variables are a fallback for zero-config / legacy deployments.
 * Without any host configured, messages go to the development mock outbox (or fail, in production).
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private cachedTransporter?: { key: string; transporter: Transporter };

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: MockOutbox,
    private readonly settings: SettingsService,
  ) {}

  private async activeConfig(): Promise<ActiveSmtp | null> {
    const s = await this.settings.get('communications');
    if (s.smtpHost) {
      return { host: s.smtpHost, port: s.smtpPort, secure: s.smtpSecure, user: s.smtpUser || undefined, pass: s.smtpPass || undefined, from: s.smtpFrom || this.config.smtp.from };
    }
    const env = this.config.smtp;
    if (env.host) return { host: env.host, port: env.port, secure: env.secure, user: env.user, pass: env.pass, from: env.from };
    return null;
  }

  private async transporter(): Promise<{ transporter: Transporter; from: string } | null> {
    const cfg = await this.activeConfig();
    if (!cfg) return null;
    const key = JSON.stringify({ host: cfg.host, port: cfg.port, secure: cfg.secure, user: cfg.user, pass: cfg.pass });
    if (this.cachedTransporter?.key !== key) {
      this.cachedTransporter = {
        key,
        transporter: nodemailer.createTransport({ host: cfg.host, port: cfg.port, secure: cfg.secure, auth: cfg.user ? { user: cfg.user, pass: cfg.pass } : undefined }),
      };
    }
    return { transporter: this.cachedTransporter.transporter, from: cfg.from };
  }

  async isConfigured(): Promise<boolean> {
    return (await this.activeConfig()) !== null;
  }

  /** Live SMTP connectivity check for the settings page's status indicator. */
  async verifyConnection(): Promise<{ configured: boolean; ok: boolean; error?: string }> {
    const t = await this.transporter();
    if (!t) return { configured: false, ok: false };
    try {
      await t.transporter.verify();
      return { configured: true, ok: true };
    } catch (err) {
      return { configured: true, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendTest(to: string): Promise<DeliveryResult> {
    const cinema = (await this.settings.get('cinema')).nameEn || 'Salamiyah Cinema';
    return this.send({
      to,
      subject: `${cinema} — SMTP test`,
      html: `<p>This is a test email from the ${cinema} Communications settings. If you received it, SMTP delivery is working.</p>`,
      text: `This is a test email from the ${cinema} Communications settings. If you received it, SMTP delivery is working.`,
    });
  }

  async send(message: MailMessage): Promise<DeliveryResult> {
    const t = await this.transporter();
    if (!t) {
      if (this.config.env === 'production') {
        return { delivered: false, mock: false, error: 'SMTP is not configured' };
      }
      this.outbox.push({
        channel: 'EMAIL',
        to: message.to,
        subject: message.subject,
        text: message.text ?? message.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
        attachments: message.attachments?.map((a) => a.filename),
      });
      this.logger.log({ msg: 'mock email delivered', to: message.to, subject: message.subject });
      return { delivered: true, mock: true };
    }
    try {
      await t.transporter.sendMail({
        from: t.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        attachments: message.attachments,
      });
      return { delivered: true, mock: false };
    } catch (err) {
      const error = err instanceof Error ? err.message : String(err);
      this.logger.warn({ msg: 'email delivery failed', to: message.to, error });
      return { delivered: false, mock: false, error };
    }
  }
}
