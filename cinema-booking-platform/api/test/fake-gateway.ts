import type { CreateIntentInput, PaymentGateway, PaymentIntent, RefundResult, VerificationResult } from '../src/modules/payments/gateway/payment-gateway';

type Outcome = 'SUCCEEDED' | 'FAILED';

/**
 * Test-only stand-in for the Sham Cash gateway (the production code has no mock provider).
 * It is registered in place of ShamCashGateway by `createApp`; tests decide how a payment ends
 * with `fakeGateway.settle(providerRef, outcome)`, and the backend then verifies it as usual.
 */
export class FakeShamCashGateway implements PaymentGateway {
  readonly code = 'SHAM_CASH' as const;
  readonly enabled = true;
  private counter = 0;
  private readonly intents = new Map<string, { amount: number; outcome?: Outcome }>();

  async createIntent(input: CreateIntentInput): Promise<PaymentIntent> {
    const providerRef = `fake_${++this.counter}_${input.paymentId.slice(0, 8)}`;
    this.intents.set(providerRef, { amount: input.amount });
    return { providerRef, checkoutUrl: `https://pay.test/${providerRef}` };
  }

  settle(providerRef: string, outcome: Outcome): void {
    const i = this.intents.get(providerRef);
    if (!i) throw new Error(`unknown provider ref ${providerRef}`);
    i.outcome = outcome;
  }

  async verify(providerRef: string): Promise<VerificationResult> {
    const i = this.intents.get(providerRef);
    if (!i?.outcome) return { status: 'PENDING', amount: i?.amount ?? 0, currency: 'SYP' };
    return i.outcome === 'SUCCEEDED'
      ? { status: 'SUCCEEDED', amount: i.amount, currency: 'SYP' }
      : { status: 'FAILED', amount: i.amount, currency: 'SYP', failureReason: 'Declined' };
  }

  async refund(providerRef: string): Promise<RefundResult> {
    return { ok: true, providerRef: `refund_${providerRef}` };
  }

  verifyWebhookSignature(): boolean {
    return true;
  }
}

export const fakeGateway = new FakeShamCashGateway();
