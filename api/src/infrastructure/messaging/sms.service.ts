import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../config/configuration';
import { SettingsService } from '../../modules/settings/settings.service';
import type { DeliveryResult } from './mail.service';
import { MockOutbox } from './mock-outbox';

/**
 * SMS gateway abstraction (used for OTP delivery). The provider and its credentials come from
 * the Super Admin "SMS Gateway" settings (tokens encrypted at rest); the legacy SMS_* environment
 * variables are a fallback. Two providers are supported out of the box:
 *  - HTTP: posts JSON {to, from, text} with a bearer token to a generic gateway URL.
 *  - TWILIO: calls the Twilio Messages REST API directly (no SDK dependency needed).
 * Without a provider configured, messages go to the development mock outbox (or fail, in production).
 */
@Injectable()
export class SmsService {
  private readonly logger = new Logger(SmsService.name);

  constructor(
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    private readonly outbox: MockOutbox,
    private readonly settings: SettingsService,
  ) {}

  private async activeGateway() {
    const s = await this.settings.get('smsGateway');
    if (s.provider === 'HTTP' && s.httpUrl) return { kind: 'HTTP' as const, httpUrl: s.httpUrl, httpToken: s.httpToken, sender: s.sender };
    if (s.provider === 'TWILIO' && s.twilioAccountSid && s.twilioAuthToken && s.twilioFromNumber) {
      return { kind: 'TWILIO' as const, accountSid: s.twilioAccountSid, authToken: s.twilioAuthToken, from: s.twilioFromNumber };
    }
    // Legacy env fallback (SMS_PROVIDER=http).
    const env = this.config.sms;
    if (env.provider === 'http' && env.httpUrl) return { kind: 'HTTP' as const, httpUrl: env.httpUrl, httpToken: env.httpToken ?? '', sender: env.sender ?? '' };
    return null;
  }

  async isConfigured(): Promise<boolean> {
    return (await this.activeGateway()) !== null;
  }

  /** Configuration check for the settings page's status indicator (no message is sent). */
  async verifyConnection(): Promise<{ configured: boolean; ok: boolean; error?: string }> {
    const gw = await this.activeGateway();
    if (!gw) return { configured: false, ok: false };
    if (gw.kind === 'HTTP') return { configured: true, ok: true };
    try {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${gw.accountSid}.json`, {
        headers: { authorization: `Basic ${Buffer.from(`${gw.accountSid}:${gw.authToken}`).toString('base64')}` },
        signal: AbortSignal.timeout(8_000),
      });
      return res.ok ? { configured: true, ok: true } : { configured: true, ok: false, error: `Twilio responded ${res.status}` };
    } catch (err) {
      return { configured: true, ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  async sendTest(to: string): Promise<DeliveryResult> {
    const cinema = (await this.settings.get('cinema')).nameEn || 'Salamiyah Cinema';
    return this.send(to, `${cinema}: this is a test SMS from the Communications settings. If you received it, SMS delivery is working.`);
  }

  async send(to: string, text: string): Promise<DeliveryResult> {
    const gw = await this.activeGateway();
    if (!gw) {
      if (this.config.env === 'production') {
        return { delivered: false, mock: false, error: 'SMS gateway is not configured' };
      }
      this.outbox.push({ channel: 'SMS', to, text });
      this.logger.log({ msg: 'mock sms delivered', to });
      return { delivered: true, mock: true };
    }
    return gw.kind === 'HTTP' ? this.sendViaHttp(gw, to, text) : this.sendViaTwilio(gw, to, text);
  }

  private async sendViaHttp(gw: { httpUrl: string; httpToken: string; sender: string }, to: string, text: string): Promise<DeliveryResult> {
    try {
      const res = await fetch(gw.httpUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...(gw.httpToken ? { authorization: `Bearer ${gw.httpToken}` } : {}) },
        body: JSON.stringify({ to, from: gw.sender, text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) return { delivered: false, mock: false, error: `SMS gateway responded ${res.status}` };
      return { delivered: true, mock: false };
    } catch (err) {
      return { delivered: false, mock: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  private async sendViaTwilio(gw: { accountSid: string; authToken: string; from: string }, to: string, text: string): Promise<DeliveryResult> {
    try {
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${gw.accountSid}/Messages.json`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          authorization: `Basic ${Buffer.from(`${gw.accountSid}:${gw.authToken}`).toString('base64')}`,
        },
        body: new URLSearchParams({ To: to, From: gw.from, Body: text }).toString(),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        return { delivered: false, mock: false, error: `Twilio responded ${res.status}${body ? `: ${body.slice(0, 200)}` : ''}` };
      }
      return { delivered: true, mock: false };
    } catch (err) {
      return { delivered: false, mock: false, error: err instanceof Error ? err.message : String(err) };
    }
  }
}
