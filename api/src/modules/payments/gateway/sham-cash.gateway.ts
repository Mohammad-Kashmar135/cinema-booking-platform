import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../../config/configuration';
import { AppError } from '../../../common/errors/app-error';
import { hmacSha256, safeEqual } from '../../../common/utils/crypto';
import { CreateIntentInput, PaymentGateway, PaymentIntent, RefundResult, VerificationResult } from './payment-gateway';

/**
 * Sham Cash adapter — READY FOR INTEGRATION, with a built-in simulation as the default.
 *
 * The official Sham Cash merchant API documentation and credentials are not available yet, so
 * until real SHAM_CASH_* credentials are set, this gateway runs a self-contained simulation:
 * `createIntent` sends the customer straight to the existing `/checkout/return/:paymentId` page
 * (no external redirect) and `verify` reports it SUCCEEDED immediately, using the amount/currency
 * it stashed in the payment's `providerPayload` at intent time. This lets checkout, box-office
 * sales, tickets and the whole booking flow be exercised end to end without a real gateway.
 *
 * To go live:
 *   1. Set SHAM_CASH_API_BASE_URL, SHAM_CASH_MERCHANT_ID, SHAM_CASH_API_KEY, SHAM_CASH_WEBHOOK_SECRET
 *      (this switches `real` on and the simulation off automatically, regardless of SHAM_CASH_MOCK).
 *   2. Adjust the request/response mappings in `createIntent`, `verify`, `refund` and
 *      `verifyWebhookSignature` to the official documentation.
 * Nothing else in the platform needs to change: bookings only use the PaymentGateway contract.
 */
@Injectable()
export class ShamCashGateway implements PaymentGateway {
  readonly code = 'SHAM_CASH' as const;
  private readonly logger = new Logger(ShamCashGateway.name);
  private readonly mockPrefix = 'mock_';

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  /** True once real merchant credentials are configured — the simulation steps aside. */
  private get real(): boolean {
    const s = this.config.payments.shamCash;
    return Boolean(s.apiBaseUrl && s.merchantId && s.apiKey);
  }

  private get mocking(): boolean {
    return !this.real && this.config.payments.shamCash.mock;
  }

  get enabled(): boolean {
    return this.real || this.config.payments.shamCash.mock;
  }

  private assertEnabled() {
    if (!this.enabled) {
      throw AppError.unavailable('PAYMENT_PROVIDER_NOT_CONFIGURED', 'Online Sham Cash payments are not configured yet');
    }
  }

  private async call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    const s = this.config.payments.shamCash;
    const res = await fetch(`${s.apiBaseUrl!.replace(/\/$/, '')}${path}`, {
      method,
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${s.apiKey}`,
        'x-merchant-id': s.merchantId!,
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) {
      this.logger.warn({ msg: 'sham cash api error', path, status: res.status });
      throw AppError.unavailable('PAYMENT_PROVIDER_ERROR', 'Payment provider is unavailable');
    }
    return (await res.json()) as T;
  }

  async createIntent(input: CreateIntentInput): Promise<PaymentIntent> {
    this.assertEnabled();
    if (this.mocking) {
      return {
        providerRef: `${this.mockPrefix}${input.paymentId}`,
        checkoutUrl: `${this.config.appUrl}/checkout/return/${input.paymentId}`,
        payload: { mock: true, amount: input.amount, currency: input.currency },
      };
    }
    // PLACEHOLDER mapping — align with the official API.
    const r = await this.call<{ id: string; checkout_url: string }>('POST', '/payments', {
      merchant_id: this.config.payments.shamCash.merchantId,
      amount: input.amount,
      currency: input.currency,
      reference: input.paymentId,
      description: `Booking ${input.bookingNumber}`,
      return_url: input.returnUrl,
      customer: { name: input.customer.name, phone: input.customer.phone, email: input.customer.email },
    });
    return { providerRef: r.id, checkoutUrl: r.checkout_url };
  }

  async verify(providerRef: string, storedPayload: Record<string, unknown> | null): Promise<VerificationResult> {
    this.assertEnabled();
    if (providerRef.startsWith(this.mockPrefix) || storedPayload?.mock) {
      return { status: 'SUCCEEDED', amount: Number(storedPayload?.amount ?? 0), currency: String(storedPayload?.currency ?? 'SYP'), raw: { mock: true } };
    }
    // PLACEHOLDER mapping — align with the official API.
    const r = await this.call<{ status: string; amount: number; currency: string; failure_reason?: string }>('GET', `/payments/${encodeURIComponent(providerRef)}`);
    const status = r.status === 'paid' || r.status === 'succeeded' ? 'SUCCEEDED' : r.status === 'failed' || r.status === 'cancelled' ? 'FAILED' : 'PENDING';
    return { status, amount: Number(r.amount), currency: r.currency, failureReason: r.failure_reason, raw: r as unknown as Record<string, unknown> };
  }

  async refund(providerRef: string, amount: number, reason: string): Promise<RefundResult> {
    this.assertEnabled();
    if (providerRef.startsWith(this.mockPrefix)) {
      this.logger.log({ msg: 'mock sham cash refund', providerRef, amount, reason });
      return { ok: true, providerRef };
    }
    try {
      const r = await this.call<{ id: string }>('POST', `/payments/${encodeURIComponent(providerRef)}/refunds`, { amount, reason });
      return { ok: true, providerRef: r.id };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Webhook authenticity check (HMAC-SHA256 of the raw body). */
  verifyWebhookSignature(rawBody: string, signature: string | undefined): boolean {
    const secret = this.config.payments.shamCash.webhookSecret;
    if (!secret || !signature) return false;
    return safeEqual(hmacSha256(secret, rawBody), signature);
  }
}
