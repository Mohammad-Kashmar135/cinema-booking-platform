import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import type { DeliveryResult } from './mail.service';
import { MockOutbox } from './mock-outbox';

/**
 * SMS gateway abstraction (used for OTP delivery only in V1).
 * `SMS_PROVIDER=http` posts JSON {to, from, text} with a bearer token to SMS_HTTP_URL —
 * adapt `sendViaHttp` to your gateway's contract once credentials are available.
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: MockOutbox,
  ) {}

  async send(to: string, text: string): Promise<DeliveryResult> {
    const { provider, httpUrl } = this.config.sms;
    if (provider === 'http' && httpUrl) return this.sendViaHttp(to, text);
    if (this.config.env === 'production') {
      return { delivered: false, mock: false, error: 'SMS gateway is not configured' };
    }
    this.outbox.push({ channel: 'SMS', to, text });
    this.logger.log({ msg: 'mock sms delivered', to });
    return { delivered: true, mock: true };
  }

  private async sendViaHttp(to: string, text: string): Promise<DeliveryResult> {
    const { httpUrl, httpToken, sender } = this.config.sms;
    try {
      const res = await fetch(httpUrl!, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(httpToken ? { authorization: `Bearer ${httpToken}` } : {}),
        },
        body: JSON.stringify({ to, from: sender, text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { delivered: false, mock: false, error: `SMS gateway responded ${res.status}` };
      return { delivered: true, mock: false };
    } catch (err) {
      return { delivered: false, mock: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
