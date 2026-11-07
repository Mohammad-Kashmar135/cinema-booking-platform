/**
 * Provider-independent payment gateway contract. Every online provider (mock, Sham Cash, …)
 * implements this interface; booking logic never talks to a provider directly.
 * Secrets stay server-side — clients only ever receive a checkout URL / reference.
 */
export interface CreateIntentInput {
  paymentId: string;
  bookingNumber: string;
  amount: number;
  currency: 'SYP';
  customer: { name: string; email?: string | null; phone?: string | null };
  returnUrl: string;
}

export interface PaymentIntent {
  providerRef: string;
  checkoutUrl: string;
  payload?: Record<string, unknown>;
}

export type VerifiedStatus = 'SUCCEEDED' | 'FAILED' | 'PENDING';

export interface VerificationResult {
  status: VerifiedStatus;
  amount: number;
  currency: string;
  failureReason?: string;
  raw?: Record<string, unknown>;
}

export interface RefundResult {
  ok: boolean;
  providerRef?: string;
  error?: string;
}

export interface PaymentGateway {
  readonly code: 'MOCK' | 'SHAM_CASH';
  readonly enabled: boolean;
  createIntent(input: CreateIntentInput): Promise<PaymentIntent>;
  /** Authoritative server-to-provider verification. Never trust client-reported results. */
  verify(providerRef: string, storedPayload: Record<string, unknown> | null): Promise<VerificationResult>;
  refund(providerRef: string, amount: number, reason: string): Promise<RefundResult>;
}
