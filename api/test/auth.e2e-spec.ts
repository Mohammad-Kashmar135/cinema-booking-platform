import { auth, createApp, Ctx, uniq } from './helpers';

describe('Authentication, OTP and sessions (e2e)', () => {
  let ctx: Ctx;
  beforeAll(async () => {
    ctx = await createApp();
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('registers with email, sends a hashed single-use OTP and verifies the email', async () => {
    const email = `reg-${uniq()}@test.local`;
    const res = await ctx.http.post('/api/auth/register').send({ name: 'Reg User', email, password: 'Secret123' });
    expect(res.status).toBe(201);
    expect(res.body.accessToken).toBeDefined();
    expect(res.body.user.emailVerified).toBe(false);
    expect(res.body.verification.devCode).toMatch(/^\d{6}$/);
    expect(res.headers['set-cookie']?.[0]).toMatch(/cb_rt=.*HttpOnly.*SameSite=Strict/i);

    const stored = await ctx.prisma.otpCode.findFirstOrThrow({ where: { target: email } });
    expect(stored.codeHash).not.toContain(res.body.verification.devCode);

    const ok = await ctx.http.post('/api/auth/verify/confirm').set(auth(res.body.accessToken)).send({ channel: 'EMAIL', code: res.body.verification.devCode });
    expect(ok.status).toBe(200);
    expect(ok.body.emailVerified).toBe(true);

    // single use
    const again = await ctx.http.post('/api/auth/verify/confirm').set(auth(res.body.accessToken)).send({ channel: 'EMAIL', code: res.body.verification.devCode });
    expect(again.status).toBe(400);
  });

  it('enforces unique email and phone', async () => {
    const tag = uniq();
    const phone = `+9639${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
    const first = await ctx.http.post('/api/auth/register').send({ name: 'A User', email: `u-${tag}@test.local`, phone, password: 'Secret123' });
    expect(first.status).toBe(201);
    const dupEmail = await ctx.http.post('/api/auth/register').send({ name: 'B User', email: `U-${tag}@TEST.local`, password: 'Secret123' });
    expect(dupEmail.status).toBe(409);
    expect(dupEmail.body.code).toBe('EMAIL_TAKEN');
    const dupPhone = await ctx.http.post('/api/auth/register').send({ name: 'C User', phone, password: 'Secret123' });
    expect(dupPhone.body.code).toBe('PHONE_TAKEN');
  });

  it('validates DTOs strictly (rejects weak passwords and unknown fields)', async () => {
    const weak = await ctx.http.post('/api/auth/register').send({ name: 'W User', email: `w-${uniq()}@test.local`, password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe('VALIDATION_FAILED');
    const extra = await ctx.http.post('/api/auth/login').send({ identifier: 'a@b.co', password: 'x', isAdmin: true });
    expect(extra.status).toBe(400);
  });

  it('logs in with email or phone + password and rejects bad credentials', async () => {
    const tag = uniq();
    const phone = `+9639${Math.floor(10_000_000 + Math.random() * 89_999_999)}`;
    await ctx.http.post('/api/auth/register').send({ name: 'L User', email: `l-${tag}@test.local`, phone, password: 'Secret123' });
    expect((await ctx.http.post('/api/auth/login').send({ identifier: `l-${tag}@test.local`, password: 'Secret123' })).status).toBe(200);
    expect((await ctx.http.post('/api/auth/login').send({ identifier: phone.replace('+963', '0'), password: 'Secret123' })).status).toBe(200);
    const bad = await ctx.http.post('/api/auth/login').send({ identifier: `l-${tag}@test.local`, password: 'Wrong1234' });
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('supports passwordless OTP login with attempt limits and resend cooldown', async () => {
    const email = `otp-${uniq()}@test.local`;
    await ctx.http.post('/api/auth/register').send({ name: 'O User', email, password: 'Secret123' });
    const req = await ctx.http.post('/api/auth/otp/request').send({ identifier: email, purpose: 'LOGIN' });
    expect(req.status).toBe(200);
    const code = req.body.devCode as string;

    const cooldown = await ctx.http.post('/api/auth/otp/request').send({ identifier: email, purpose: 'LOGIN' });
    expect(cooldown.status).toBe(429);
    expect(cooldown.body.code).toBe('OTP_COOLDOWN');

    const wrong = code === '000000' ? '111111' : '000000';
    for (let i = 0; i < 5; i++) {
      const r = await ctx.http.post('/api/auth/otp/login').send({ identifier: email, code: wrong });
      expect(r.status).toBe(400);
    }
    const locked = await ctx.http.post('/api/auth/otp/login').send({ identifier: email, code });
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('OTP_LOCKED');

    // New code after cooldown works and is single-use.
    await ctx.prisma.otpCode.updateMany({ where: { target: email }, data: { createdAt: new Date(Date.now() - 120_000) } });
    const fresh = await ctx.http.post('/api/auth/otp/request').send({ identifier: email, purpose: 'LOGIN' });
    const ok = await ctx.http.post('/api/auth/otp/login').send({ identifier: email, code: fresh.body.devCode });
    expect(ok.status).toBe(200);
    expect(ok.body.user.emailVerified).toBe(true);
    const reuse = await ctx.http.post('/api/auth/otp/login').send({ identifier: email, code: fresh.body.devCode });
    expect(reuse.status).toBe(400);
  });

  it('does not reveal whether an account exists when requesting codes', async () => {
    const res = await ctx.http.post('/api/auth/otp/request').send({ identifier: `nobody-${uniq()}@test.local`, purpose: 'RESET_PASSWORD' });
    expect(res.status).toBe(200);
    expect(res.body.sent).toBe(true);
    expect(res.body.devCode).toBeUndefined();
  });

  it('resets a forgotten password and revokes all sessions', async () => {
    const email = `fp-${uniq()}@test.local`;
    const reg = await ctx.http.post('/api/auth/register').send({ name: 'F User', email, password: 'Secret123' });
    const oldToken = reg.body.accessToken;
    const req = await ctx.http.post('/api/auth/otp/request').send({ identifier: email, purpose: 'RESET_PASSWORD' });
    const reset = await ctx.http.post('/api/auth/password/reset').send({ identifier: email, code: req.body.devCode, newPassword: 'NewSecret456' });
    expect(reset.status).toBe(200);
    expect((await ctx.http.get('/api/auth/me').set(auth(oldToken))).status).toBe(401);
    expect((await ctx.http.post('/api/auth/login').send({ identifier: email, password: 'NewSecret456' })).status).toBe(200);
  });

  it('rotates refresh tokens and revokes the session on refresh-token reuse', async () => {
    const email = `rt-${uniq()}@test.local`;
    await ctx.http.post('/api/auth/register').send({ name: 'R User', email, password: 'Secret123' });
    const login = await ctx.http.post('/api/auth/login').set('X-Auth-Mode', 'token').send({ identifier: email, password: 'Secret123' });
    const r1 = login.body.refreshToken as string;
    expect(r1).toBeDefined();
    const rot = await ctx.http.post('/api/auth/refresh').set('X-Auth-Mode', 'token').send({ refreshToken: r1 });
    expect(rot.status).toBe(200);
    const r2 = rot.body.refreshToken as string;
    expect(r2).not.toEqual(r1);
    const reuse = await ctx.http.post('/api/auth/refresh').send({ refreshToken: r1 });
    expect(reuse.status).toBe(401);
    expect(reuse.body.code).toBe('REFRESH_REUSED');
    expect((await ctx.http.post('/api/auth/refresh').send({ refreshToken: r2 })).status).toBe(401);
  });

  it('cookie-based refresh requires the anti-CSRF header', async () => {
    const email = `ck-${uniq()}@test.local`;
    const reg = await ctx.http.post('/api/auth/register').send({ name: 'C User', email, password: 'Secret123' });
    const cookie = reg.headers['set-cookie'][0].split(';')[0];
    expect((await ctx.http.post('/api/auth/refresh').set('Cookie', cookie)).status).toBe(403);
    const ok = await ctx.http.post('/api/auth/refresh').set('Cookie', cookie).set('X-Requested-With', 'XMLHttpRequest');
    expect(ok.status).toBe(200);
  });

  it('logs out of all sessions', async () => {
    const email = `lo-${uniq()}@test.local`;
    await ctx.http.post('/api/auth/register').send({ name: 'X User', email, password: 'Secret123' });
    const a = (await ctx.http.post('/api/auth/login').send({ identifier: email, password: 'Secret123' })).body.accessToken;
    const b = (await ctx.http.post('/api/auth/login').send({ identifier: email, password: 'Secret123' })).body.accessToken;
    expect((await ctx.http.post('/api/auth/logout-all').set(auth(a))).status).toBe(200);
    expect((await ctx.http.get('/api/auth/me').set(auth(b))).status).toBe(401);
  });

  it('deletes an account after OTP and anonymises personal data', async () => {
    const email = `del-${uniq()}@test.local`;
    const reg = await ctx.http.post('/api/auth/register').send({ name: 'Delete Me', email, password: 'Secret123' });
    const token = reg.body.accessToken;
    const req = await ctx.http.post('/api/users/me/delete/request').set(auth(token)).send({ channel: 'EMAIL' });
    expect(req.status).toBe(200);
    const conf = await ctx.http.post('/api/users/me/delete/confirm').set(auth(token)).send({ channel: 'EMAIL', code: req.body.devCode });
    expect(conf.status).toBe(200);
    const user = await ctx.prisma.user.findUniqueOrThrow({ where: { id: reg.body.user.id } });
    expect(user).toMatchObject({ email: null, phone: null, passwordHash: null, status: 'DELETED', name: 'Deleted user' });
    expect((await ctx.http.post('/api/auth/login').send({ identifier: email, password: 'Secret123' })).status).toBe(401);
  });

  it('reports Google sign-in as not configured when no client id is set', async () => {
    const res = await ctx.http.post('/api/auth/google').send({ idToken: 'x'.repeat(40) });
    expect(res.status).toBe(503);
    expect(res.body.code).toBe('GOOGLE_NOT_CONFIGURED');
  });
});
