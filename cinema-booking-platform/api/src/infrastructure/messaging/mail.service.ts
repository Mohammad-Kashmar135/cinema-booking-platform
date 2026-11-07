import { Inject, Injectable, Logger } from '@nestjs/common';
import nodemailer, { Transporter } from 'nodemailer';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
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

/**
 * SMTP delivery. Credentials come exclusively from environment variables.
 * Without SMTP_HOST (non-production) messages go to the development mock outbox.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter?: Transporter;

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: MockOutbox,
  ) {
    const { host, port, secure, user, pass } = config.smtp;
    if (host) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: user ? { user, pass } : undefined,
      });
    }
  }

  get isConfigured(): boolean {
    return Boolean(this.transporter);
  }

  async send(message: MailMessage): Promise<DeliveryResult> {
    if (!this.transporter) {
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
      await this.transporter.sendMail({
        from: this.config.smtp.from,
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
