import { loadConfig } from '../../../config/configuration';
import { MockPaymentGateway } from './mock.gateway';

describe('MockPaymentGateway', () => {
  const gw = new MockPaymentGateway(loadConfig({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://x', PAYMENT_MOCK_SECRET: 'unit-secret' } as NodeJS.ProcessEnv));

  it('verifies a signed approval for the exact amount', async () => {
    const intent = await gw.createIntent({ paymentId: 'p1', bookingNumber: 'CB-1', amount: 1000, currency: 'SYP', customer: { name: 'x' }, returnUrl: 'http://x' });
    expect(intent.checkoutUrl).toContain('/checkout/mock/p1');
    const stored = gw.complete(intent.providerRef, 1000, 'APPROVED');
    expect((await gw.verify(intent.providerRef, stored)).status).toBe('SUCCEEDED');
  });

  it('treats declined, unsigned, tampered or pending results as not paid', async () => {
    expect((await gw.verify('mock_1', gw.complete('mock_1', 500, 'DECLINED'))).status).toBe('FAILED');
    expect((await gw.verify('mock_1', { state: 'PENDING' })).status).toBe('PENDING');
    const signed = gw.complete('mock_1', 500, 'APPROVED');
    expect((await gw.verify('mock_1', { ...signed, amount: 1 })).status).toBe('FAILED');
    expect((await gw.verify('mock_2', signed)).status).toBe('FAILED');
  });
});
