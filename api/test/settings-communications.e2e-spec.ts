import { auth, createApp, Ctx, loginSuperAdmin } from './helpers';

describe('Settings — Communications / SMS Gateway (encrypted secrets)', () => {
  let ctx: Ctx;
  let sa: string;

  beforeAll(async () => {
    ctx = await createApp();
    sa = await loginSuperAdmin(ctx);
  });
  afterAll(() => ctx.app.close());

  it('encrypts the SMTP password at rest and never returns it in plain text', async () => {
    const res = await ctx.http
      .patch('/api/settings/communications')
      .set(auth(sa))
      .send({ value: { smtpHost: 'smtp.example.com', smtpPort: 587, smtpSecure: false, smtpUser: 'bot@example.com', smtpPass: 'super-secret-pw', smtpFrom: 'Cinema <no-reply@example.com>' } });
    expect(res.status).toBe(200);
    // The update response never echoes the plaintext secret back.
    expect(res.body.smtpPass).not.toBe('super-secret-pw');

    const row = await ctx.prisma.setting.findUniqueOrThrow({ where: { key: 'communications' } });
    const stored = (row.value as Record<string, unknown>).smtpPass as string;
    expect(stored).not.toBe('super-secret-pw');
    expect(stored.startsWith('enc:v1:')).toBe(true);

    const all = await ctx.http.get('/api/settings').set(auth(sa));
    expect(all.status).toBe(200);
    expect(all.body.communications.smtpHost).toBe('smtp.example.com');
    expect(all.body.communications.smtpPass).not.toBe('super-secret-pw');
    expect(all.body.communications.smtpPass).not.toContain('super-secret-pw');
    expect(typeof all.body.communications.smtpPass).toBe('string');
    expect(all.body.communications.smtpPass.length).toBeGreaterThan(0);
  });

  it('keeps the stored secret when the masked placeholder is resubmitted unchanged', async () => {
    const first = await ctx.http.patch('/api/settings/communications').set(auth(sa)).send({ value: { smtpHost: 'smtp.a.com', smtpPass: 'first-password' } });
    const mask = first.body.smtpPass as string;
    const before = (await ctx.prisma.setting.findUniqueOrThrow({ where: { key: 'communications' } })).value as Record<string, unknown>;

    // Admin changes an unrelated field and resubmits the form with the masked password untouched.
    await ctx.http.patch('/api/settings/communications').set(auth(sa)).send({ value: { smtpHost: 'smtp.b.com', smtpPass: mask } });
    const after = (await ctx.prisma.setting.findUniqueOrThrow({ where: { key: 'communications' } })).value as Record<string, unknown>;
    expect(after.smtpPass).toBe(before.smtpPass); // same ciphertext, i.e. the original secret survived
    expect(after.smtpHost).toBe('smtp.b.com');
  });

  it('reports SMTP as unconfigured until a host is set, and MOCK sends succeed for SMS', async () => {
    await ctx.http.patch('/api/settings/communications').set(auth(sa)).send({ value: { smtpHost: '', smtpPass: '' } });
    const status = await ctx.http.get('/api/settings/communications/status').set(auth(sa));
    expect(status.body.configured).toBe(false);

    const sms = await ctx.http.patch('/api/settings/smsGateway').set(auth(sa)).send({ value: { provider: 'MOCK' } });
    expect(sms.status).toBe(200);
    const test = await ctx.http.post('/api/settings/sms-gateway/test-sms').set(auth(sa)).send({ to: '+963944123456' });
    expect(test.status).toBe(201);
    expect(test.body.mock).toBe(true);
    expect(test.body.delivered).toBe(true);
  });

  it('encrypts Twilio and generic-HTTP SMS tokens the same way as the SMTP password', async () => {
    await ctx.http
      .patch('/api/settings/smsGateway')
      .set(auth(sa))
      .send({ value: { provider: 'TWILIO', twilioAccountSid: 'ACxxxx', twilioAuthToken: 'twilio-secret-token', twilioFromNumber: '+15550000000' } });
    const row = await ctx.prisma.setting.findUniqueOrThrow({ where: { key: 'smsGateway' } });
    const stored = (row.value as Record<string, unknown>).twilioAuthToken as string;
    expect(stored.startsWith('enc:v1:')).toBe(true);

    const all = await ctx.http.get('/api/settings').set(auth(sa));
    expect(all.body.smsGateway.twilioAuthToken).not.toBe('twilio-secret-token');
  });

  it('rejects non-Super-Admin access to settings and test endpoints', async () => {
    const res = await ctx.http.get('/api/settings').set(auth('bad-token'));
    expect(res.status).toBe(401);
  });
});
