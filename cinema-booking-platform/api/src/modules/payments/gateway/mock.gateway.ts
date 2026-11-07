import { Inject, Injectable } from '@nestjs/common';
import { APP_CONFIG, AppConfig } from '../../../config/configuration';
import { AppError } from '../../../common/errors/app-error';
import { hmacSha256, randomToken, safeEqual } from '../../../common/utils/crypto';
import { CreateIntentInput, PaymentGateway, PaymentIntent, RefundResult, VerificationResult } from './payment-gateway';

export type MockOutcome = 'APPROVED' | 'DECLINED';

/**
 * Development/test provider. It behaves like a hosted checkout: the customer is sent to a
 * checkout page, the "provider" records a signed outcome, and the backend later verifies that
 * signature server-side — mirroring how a real gateway's verification API is used.
 */
@Injectable()
export class MockPaymentGateway implements PaymentGateway {
  readonly code = 'MOCK' as const;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  get enabled(): boolean {
    return this.config.payments.mockEnabled;
  }

  private sign(providerRef: string, amount: number, outcome: MockOutcome): string {
    return hmacSha256(this.config.payments.mockSecret, `${providerRef}:${amount}:${outcome}`);
  }

  async createIntent(input: CreateIntentInput): Promise<PaymentIntent> {
    if (!this.enabled) throw AppError.unavailable('PAYMENT_METHOD_DISABLED', 'Mock payments are disabled');
    const providerRef = `mock_${randomToken(12)}`;
    return {
      providerRef,
      checkoutUrl: `${this.config.appUrl}/checkout/mock/${input.paymentId}`,
      payload: { state: 'PENDING', amount: input.amount },
    };
  }

  /** Simulates the provider recording the customer's decision on its hosted page. */
  complete(providerRef: string, amount: number, outcome: MockOutcome): Record<string, unknown> {
    if (!this.enabled) throw AppError.unavailable('PAYMENT_METHOD_DISABLED', 'Mock payments are disabled');
    return { state: outcome, amount, signature: this.sign(providerRef, amount, outcome), completedAt: new Date().toISOString() };
  }

  async verify(providerRef: string, stored: Record<string, unknown> | null): Promise<VerificationResult> {
    const state = stored?.state as string | undefined;
    const amount = Number(stored?.amount ?? 0);
    if (state !== 'APPROVED' && state !== 'DECLINED') return { status: 'PENDING', amount, currency: 'SYP' };
    const signature = String(stored?.signature ?? '');
    if (!safeEqual(signature, this.sign(providerRef, amount, state))) {
      return { status: 'FAILED', amount, currency: 'SYP', failureReason: 'Invalid provider signature' };
    }
    return state === 'APPROVED'
      ? { status: 'SUCCEEDED', amount, currency: 'SYP', raw: stored ?? undefined }
      : { status: 'FAILED', amount, currency: 'SYP', failureReason: 'Declined by customer' };
  }

  async refund(_providerRef: string, _amount: number): Promise<RefundResult> {
    return { ok: true, providerRef: `mockrf_${randomToken(8)}` };
  }
}
