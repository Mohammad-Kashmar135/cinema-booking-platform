import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { auth, createApp, createScenario, createVerifiedCustomer, Ctx, loginSuperAdmin } from './helpers';

describe('Audit logs, settings, maintenance, notifications, reports and backups (e2e)', () => {
  let ctx: Ctx;
  let sa: string;

  beforeAll(async () => {
    ctx = await createApp();
    sa = await loginSuperAdmin(ctx);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('records audit entries with actor, old/new values, reason and IP', async () => {
    const res = await ctx.http.patch('/api/settings/booking').set(auth(sa)).send({ value: { holdMinutes: 12 }, reason: 'Longer checkout' });
    expect(res.status).toBe(200);
    const logs = await ctx.http.get('/api/audit-logs?entity=Setting&entityId=booking').set(auth(sa));
    const entry = logs.body.items[0];
    expect(entry).toMatchObject({ action: 'settings.update', reason: 'Longer checkout', actor: expect.objectContaining({ email: 'root@test.local' }) });
    expect(entry.oldValues.holdMinutes).toBe(10);
    expect(entry.newValues.holdMinutes).toBe(12);
    expect(entry.ip).toBeTruthy();
    await ctx.http.patch('/api/settings/booking').set(auth(sa)).send({ value: { holdMinutes: 10 } });
  });

  it('makes audit logs immutable at the database level', async () => {
    const one = await ctx.prisma.auditLog.findFirstOrThrow();
    await expect(ctx.prisma.auditLog.update({ where: { id: one.id }, data: { reason: 'tampered' } })).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.auditLog.delete({ where: { id: one.id } })).rejects.toThrow(/append-only/);
    await expect(ctx.prisma.$executeRawUnsafe('TRUNCATE audit_logs')).rejects.toThrow(/append-only/);
  });

  it('validates settings strictly', async () => {
    const bad = await ctx.http.patch('/api/settings/fees').set(auth(sa)).send({ value: { tax: { enabled: true, type: 'PERCENTAGE', value: 150 } } });
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe('INVALID_SETTING');
    const pub = await ctx.http.get('/api/settings/public');
    expect(pub.body.currency).toBe('SYP');
    expect(JSON.stringify(pub.body)).not.toMatch(/SMTP|secret|password/i);
  });

  it('applies the service fee as a percentage when configured', async () => {
    await ctx.http.patch('/api/settings/fees').set(auth(sa)).send({ value: { serviceFee: { enabled: true, type: 'PERCENTAGE', value: 10 }, tax: { enabled: true, type: 'PERCENTAGE', value: 5 } } });
    const sc = await createScenario(ctx, sa, { startsInHours: 50 });
    const q = await ctx.http.post('/api/bookings/quote').send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A01, sc.seats.A02] });
    expect(q.body).toMatchObject({ subtotal: 100_000, serviceFee: 10_000, tax: 5_500, total: 115_500 });
    await ctx.http.patch('/api/settings/fees').set(auth(sa)).send({ value: { serviceFee: { enabled: true, type: 'FIXED', value: 2000 }, tax: { enabled: false, type: 'PERCENTAGE', value: 0 } } });
  });

  it('blocks customers during maintenance while staff keep access, then ends early', async () => {
    const c = await createVerifiedCustomer(ctx);
    const w = await ctx.http
      .post('/api/maintenance')
      .set(auth(sa))
      .send({ startsAt: new Date(Date.now() - 1000).toISOString(), endsAt: new Date(Date.now() + 3_600_000).toISOString(), messageEn: 'Upgrading', messageAr: 'تحديث' });
    expect(w.status).toBe(201);
    const blocked = await ctx.http.get('/api/movies').set(auth(c.token));
    expect(blocked.status).toBe(503);
    expect(blocked.body.code).toBe('MAINTENANCE_MODE');
    expect((await ctx.http.get('/api/maintenance/status')).body.active).toBe(true);
    expect((await ctx.http.get('/api/movies/admin/list').set(auth(sa))).status).toBe(200);
    expect((await ctx.http.post('/api/auth/login').send({ identifier: 'root@test.local', password: 'RootPass123' })).status).toBe(200);
    const end = await ctx.http.post(`/api/maintenance/${w.body.id}/end`).set(auth(sa));
    expect(end.body.status).toBe('COMPLETED');
    expect((await ctx.http.get('/api/movies').set(auth(c.token))).status).toBe(200);
  });

  it('lets Super Admin edit, preview, test and restore notification templates', async () => {
    const upd = await ctx.http.put('/api/notifications/admin/templates/NEW_MOVIE/EMAIL').set(auth(sa)).send({ subjectEn: 'Fresh: {{movie}}' });
    expect(upd.status).toBe(200);
    const prev = await ctx.http.post('/api/notifications/admin/templates/NEW_MOVIE/preview').set(auth(sa)).send({ lang: 'en', channel: 'EMAIL' });
    expect(prev.body.subject).toBe('Fresh: Dune: Part Two');
    expect(prev.body.html).toContain('<!doctype html>');
    const test = await ctx.http.post('/api/notifications/admin/templates/NEW_MOVIE/test').set(auth(sa)).send({ lang: 'ar', to: 'qa@test.local' });
    expect(test.body.delivered).toBe(true);
    await ctx.http.post('/api/notifications/admin/templates/NEW_MOVIE/restore').set(auth(sa));
    const list = await ctx.http.get('/api/notifications/admin/templates').set(auth(sa));
    const t = list.body.templates.find((x: { type: string; channel: string }) => x.type === 'NEW_MOVIE' && x.channel === 'EMAIL');
    expect(t.subjectEn).toBe('Now at the cinema: {{movie}}');
    const logs = await ctx.http.get('/api/notifications/admin/deliveries?search=qa@test.local').set(auth(sa));
    expect(logs.body.total).toBeGreaterThan(0);
  });

  it('serves reports with date filtering and Excel/PDF exports', async () => {
    const from = new Date(Date.now() - 86_400_000).toISOString();
    const to = new Date(Date.now() + 7 * 86_400_000).toISOString();
    for (const r of ['overview', 'movies', 'best-selling', 'showtimes', 'payments', 'levels']) {
      const res = await ctx.http.get(`/api/reports/${r}?from=${from}&to=${to}`).set(auth(sa));
      expect(res.status).toBe(200);
    }
    const levels = await ctx.http.get(`/api/reports/levels?from=${from}&to=${to}`).set(auth(sa));
    expect(levels.body.map((l: { code: string }) => l.code)).toEqual(expect.arrayContaining(['GROUND', 'BALCONY']));
    const xlsx = await ctx.http.get(`/api/reports/export?type=movies&format=xlsx&from=${from}&to=${to}`).set(auth(sa));
    expect(xlsx.headers['content-type']).toContain('spreadsheetml');
    const pdf = await ctx.http.get(`/api/reports/export?type=levels&format=pdf&from=${from}&to=${to}`).set(auth(sa));
    expect(pdf.headers['content-type']).toBe('application/pdf');
  });

  it('creates encrypted manual backups and restores them with a safety backup and verification', async () => {
    const created = await ctx.http.post('/api/backups').set(auth(sa));
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('COMPLETED');
    const file = join(process.env.BACKUP_DIR!, created.body.filename);
    expect(existsSync(file)).toBe(true);
    const { readFileSync } = await import('node:fs');
    expect(readFileSync(file).subarray(0, 4).toString()).toBe('CBK1');

    const marker = await ctx.http.post('/api/genres').set(auth(sa)).send({ slug: `after-backup-${Date.now()}`, nameEn: 'After', nameAr: 'بعد' });
    expect(marker.status).toBe(201);
    const auditBefore = await ctx.prisma.auditLog.count();

    const wrong = await ctx.http.post(`/api/backups/${created.body.id}/restore`).set(auth(sa)).send({ confirm: 'yes' });
    expect(wrong.status).toBe(400);
    const restored = await ctx.http.post(`/api/backups/${created.body.id}/restore`).set(auth(sa)).send({ confirm: 'RESTORE' });
    expect(restored.status).toBe(200);
    expect(restored.body.success).toBe(true);
    expect(restored.body.preRestoreBackup).toMatch(/^pre-restore-/);
    expect(restored.body.verification.checks.auditTriggers).toBe(2);

    // Data written after the backup is rolled back, while the audit trail is preserved.
    expect(await ctx.prisma.genre.findUnique({ where: { id: marker.body.id } })).toBeNull();
    expect(await ctx.prisma.auditLog.count()).toBeGreaterThanOrEqual(auditBefore);
    const backups = await ctx.http.get('/api/backups').set(auth(sa));
    expect(backups.body.map((b: { kind: string }) => b.kind)).toEqual(expect.arrayContaining(['MANUAL', 'PRE_RESTORE']));
  });
});
