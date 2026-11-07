import { auth, buySeats, createApp, createScenario, createStaff, createVerifiedCustomer, Ctx, loginSuperAdmin } from './helpers';

describe('Box office, cancellations, refunds, scanner and RBAC (e2e)', () => {
  let ctx: Ctx;
  let sa: string;
  let sc: Awaited<ReturnType<typeof createScenario>>;
  let clerk: { id: string; token: string };
  let scanner: { id: string; token: string };

  beforeAll(async () => {
    ctx = await createApp();
    sa = await loginSuperAdmin(ctx);
    sc = await createScenario(ctx, sa, { startsInHours: 1 });
    clerk = await createStaff(ctx, sa, ['STAFF_CLERK']);
    scanner = await createStaff(ctx, sa, ['STAFF_SCANNER']);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  describe('RBAC enforced on the backend', () => {
    it('denies customers access to admin, staff and report endpoints', async () => {
      const c = await createVerifiedCustomer(ctx);
      for (const [method, url] of [
        ['get', '/api/admin/staff'],
        ['get', '/api/reports/overview'],
        ['get', '/api/audit-logs'],
        ['get', '/api/bookings'],
        ['get', '/api/settings'],
        ['post', '/api/box-office/bookings'],
        ['post', '/api/scanner/scan'],
        ['get', '/api/backups'],
      ] as const) {
        const res = await ctx.http[method](url).set(auth(c.token)).send({});
        expect([403]).toContain(res.status);
      }
    });

    it('limits scanners to scanning and clerks to box-office operations', async () => {
      expect((await ctx.http.post('/api/box-office/bookings').set(auth(scanner.token)).send({})).status).toBe(403);
      expect((await ctx.http.get('/api/reports/overview').set(auth(clerk.token))).status).toBe(403);
      expect((await ctx.http.post('/api/scanner/scan').set(auth(clerk.token)).send({ payload: 'CBT1:xxxxxxxxxxxxxxxxxxxxxxxx', deviceId: 'dev-1234' })).status).toBe(403);
      expect((await ctx.http.get('/api/settings').set(auth(clerk.token))).status).toBe(403);
    });

    it('lets one staff member hold both Scanner and Clerk capabilities', async () => {
      const both = await createStaff(ctx, sa, ['STAFF_SCANNER', 'STAFF_CLERK']);
      const me = await ctx.http.get('/api/auth/me').set(auth(both.token));
      expect(me.body.roles.sort()).toEqual(['STAFF_CLERK', 'STAFF_SCANNER']);
      expect(me.body.permissions).toEqual(expect.arrayContaining(['tickets.scan', 'box_office.sell', 'bookings.cancel']));
    });

    it('grants Admins only their individually assigned permissions and reserves settings for Super Admin', async () => {
      const admin = await createStaff(ctx, sa, ['ADMIN'], ['movies.manage']);
      expect((await ctx.http.get('/api/movies/admin/list').set(auth(admin.token))).status).toBe(200);
      expect((await ctx.http.get('/api/reports/overview').set(auth(admin.token))).status).toBe(403);
      expect((await ctx.http.patch('/api/settings/fees').set(auth(admin.token)).send({ value: {} })).status).toBe(403);
      expect((await ctx.http.post('/api/admin/staff').set(auth(admin.token)).send({})).status).toBe(403);

      const upd = await ctx.http.put(`/api/admin/staff/${admin.id}/permissions`).set(auth(sa)).send({ permissions: ['movies.manage', 'reports.view'] });
      expect(upd.status).toBe(200);
      expect((await ctx.http.get('/api/reports/overview').set(auth(admin.token))).status).toBe(200);
    });

    it('applies permission revocation immediately (no stale token privileges)', async () => {
      const admin = await createStaff(ctx, sa, ['ADMIN'], ['genres.manage']);
      expect((await ctx.http.post('/api/genres').set(auth(admin.token)).send({ slug: `g-${Date.now()}`, nameEn: 'G', nameAr: 'ج' })).status).toBe(201);
      await ctx.http.put(`/api/admin/staff/${admin.id}/permissions`).set(auth(sa)).send({ permissions: [] });
      expect((await ctx.http.post('/api/genres').set(auth(admin.token)).send({ slug: `h-${Date.now()}`, nameEn: 'H', nameAr: 'ح' })).status).toBe(403);
    });
  });

  describe('Box office walk-in bookings', () => {
    it('sells to a walk-in customer, records cash and the employee, and issues tickets', async () => {
      const res = await ctx.http
        .post('/api/box-office/bookings')
        .set(auth(clerk.token))
        .send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A1, sc.seats['D3-16']], customerName: 'Walk In', customerPhone: '0944123456', paymentMethod: 'CASH' });
      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'CONFIRMED', source: 'BOX_OFFICE', customerName: 'Walk In', customerPhone: '+963944123456', userId: null });
      expect(res.body.createdBy.id).toBe(clerk.id);
      expect(res.body.payments[0]).toMatchObject({ method: 'CASH', status: 'SUCCEEDED', amount: res.body.total });
      expect(res.body.tickets).toHaveLength(2);
      const payment = await ctx.prisma.payment.findFirstOrThrow({ where: { bookingId: res.body.id } });
      expect(payment.recordedById).toBe(clerk.id);
    });

    it('requires a customer name and phone', async () => {
      const res = await ctx.http.post('/api/box-office/bookings').set(auth(clerk.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A2], paymentMethod: 'CASH' });
      expect(res.status).toBe(400);
    });
  });

  describe('Cancellation rules', () => {
    it('customers cannot cancel online; staff cancel with audit data and capped refunds', async () => {
      const c = await createVerifiedCustomer(ctx);
      const booking = await buySeats(ctx, c.token, sc.showtimeId, [sc.seats.B10, sc.seats.B11]);
      const self = await ctx.http.post(`/api/bookings/${booking.id}/cancel`).set(auth(c.token)).send({ reason: 'changed plans', refundDestination: 'WALLET' });
      expect(self.status).toBe(403);

      const tooMuch = await ctx.http.post(`/api/bookings/${booking.id}/cancel`).set(auth(clerk.token)).send({ reason: 'At counter', refundDestination: 'WALLET', refundAmount: booking.total + 1 });
      expect(tooMuch.status).toBe(400);
      expect(tooMuch.body.code).toBe('REFUND_EXCEEDS_PAYMENT');
      expect((await ctx.prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe('CONFIRMED');

      const half = Math.floor(booking.total / 2);
      const ok = await ctx.http.post(`/api/bookings/${booking.id}/cancel`).set(auth(clerk.token)).send({ reason: 'Customer request at counter', refundDestination: 'WALLET', refundAmount: half });
      expect(ok.status).toBe(200);
      expect(ok.body).toMatchObject({ status: 'CANCELLED', cancelSource: 'BOX_OFFICE', cancelReason: 'Customer request at counter' });
      expect(ok.body.cancelledBy.id).toBe(clerk.id);
      expect(ok.body.cancelledAt).toBeTruthy();
      expect(ok.body.tickets.every((t: { status: string }) => t.status === 'CANCELLED')).toBe(true);

      // Remaining refund through the refunds endpoint: cumulative cap enforced.
      const paymentId = ok.body.payments[0].id;
      const over = await ctx.http.post(`/api/payments/${paymentId}/refunds`).set(auth(sa)).send({ amount: booking.total - half + 1, destination: 'WALLET', reason: 'Top up refund' });
      expect(over.body.code).toBe('REFUND_EXCEEDS_PAYMENT');
      const rest = await ctx.http.post(`/api/payments/${paymentId}/refunds`).set(auth(sa)).send({ amount: booking.total - half, destination: 'WALLET', reason: 'Top up refund' });
      expect(rest.status).toBe(201);
      const payment = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
      expect(payment).toMatchObject({ status: 'REFUNDED', refundedAmount: booking.total });
      expect((await ctx.http.get('/api/wallet').set(auth(c.token))).body.balance).toBe(booking.total);

      // Seats are available again.
      const map = await ctx.http.get(`/api/showtimes/${sc.showtimeId}/seats`);
      const b10 = map.body.levels[0].sections[1].seats.find((s: { label: string }) => s.label === 'B10');
      expect(b10.state).toBe('AVAILABLE');
    });
  });

  describe('QR ticket scanning', () => {
    it('admits a ticket once, rejects duplicates and unknown codes, and logs every scan', async () => {
      const c = await createVerifiedCustomer(ctx);
      const booking = await buySeats(ctx, c.token, sc.showtimeId, [sc.seats.C5, sc.seats.C6]);
      const tickets = (await ctx.http.get(`/api/tickets/booking/${booking.id}`).set(auth(c.token))).body;
      const first = await ctx.http.post('/api/scanner/scan').set(auth(scanner.token)).send({ payload: tickets[0].qrPayload, deviceId: 'gate-phone-1' });
      expect(first.body.result).toBe('VALID');
      expect(first.body.ticket.seat).toBe(tickets[0].seat);
      expect(first.body.booking.bookingNumber).toBe(booking.bookingNumber);
      const dup = await ctx.http.post('/api/scanner/scan').set(auth(scanner.token)).send({ payload: tickets[0].qrPayload, deviceId: 'gate-phone-2' });
      expect(dup.body.result).toBe('ALREADY_USED');
      expect(dup.body.previousUse.deviceId).toBe('gate-phone-1');
      const bad = await ctx.http.post('/api/scanner/scan').set(auth(scanner.token)).send({ payload: 'CBT1:notarealtokennotarealtoken00', deviceId: 'gate-phone-1' });
      expect(bad.body.result).toBe('INVALID');
      const logs = await ctx.prisma.scanLog.findMany({ where: { employeeId: scanner.id } });
      expect(logs.map((l) => l.result)).toEqual(expect.arrayContaining(['VALID', 'ALREADY_USED', 'INVALID']));
      expect(logs.every((l) => l.deviceId && l.scannedAt)).toBe(true);
    });

    it('admits concurrently scanned tickets exactly once', async () => {
      const c = await createVerifiedCustomer(ctx);
      const booking = await buySeats(ctx, c.token, sc.showtimeId, [sc.seats.C20]);
      const [t] = (await ctx.http.get(`/api/tickets/booking/${booking.id}`).set(auth(c.token))).body;
      const results = await Promise.all(
        ['d-a1', 'd-b2', 'd-c3', 'd-d4'].map((d) => ctx.http.post('/api/scanner/scan').set(auth(scanner.token)).send({ payload: t.qrPayload, deviceId: `dev-${d}` })),
      );
      expect(results.filter((r) => r.body.result === 'VALID')).toHaveLength(1);
    });

    it('syncs the offline queue idempotently and flags cross-device reuse conflicts', async () => {
      const c = await createVerifiedCustomer(ctx);
      const booking = await buySeats(ctx, c.token, sc.showtimeId, [sc.seats.C30, sc.seats.C31]);
      const [t1, t2] = (await ctx.http.get(`/api/tickets/booking/${booking.id}`).set(auth(c.token))).body;

      const manifest = await ctx.http.get('/api/scanner/manifest').set(auth(scanner.token));
      expect(manifest.status).toBe(200);
      expect(JSON.stringify(manifest.body)).not.toContain(t1.qrPayload.slice(5));

      const now = Date.now();
      const deviceA = await ctx.http.post('/api/scanner/sync').set(auth(scanner.token)).send({
        deviceId: 'offline-dev-A',
        scans: [
          { clientScanId: `a-${now}-1`, payload: t1.qrPayload, scannedAt: new Date(now - 60_000).toISOString() },
          { clientScanId: `a-${now}-2`, payload: t2.qrPayload, scannedAt: new Date(now - 50_000).toISOString() },
        ],
      });
      expect(deviceA.body).toMatchObject({ processed: 2, conflicts: 0 });
      const deviceB = await ctx.http.post('/api/scanner/sync').set(auth(scanner.token)).send({
        deviceId: 'offline-dev-B',
        scans: [{ clientScanId: `b-${now}-1`, payload: t1.qrPayload, scannedAt: new Date(now - 40_000).toISOString() }],
      });
      expect(deviceB.body.conflicts).toBe(1);
      expect(deviceB.body.results[0].result).toBe('OFFLINE_CONFLICT');
      const retry = await ctx.http.post('/api/scanner/sync').set(auth(scanner.token)).send({
        deviceId: 'offline-dev-A',
        scans: [{ clientScanId: `a-${now}-1`, payload: t1.qrPayload, scannedAt: new Date(now - 60_000).toISOString() }],
      });
      expect(retry.body.results[0].result).toBe('VALID');
      expect(await ctx.prisma.scanLog.count({ where: { clientScanId: `a-${now}-1` } })).toBe(1);
    });

    it('rejects tickets outside the admission window', async () => {
      const later = await createScenario(ctx, sa, { startsInHours: 48 });
      const c = await createVerifiedCustomer(ctx);
      const booking = await buySeats(ctx, c.token, later.showtimeId, [later.seats.A1]);
      const [t] = (await ctx.http.get(`/api/tickets/booking/${booking.id}`).set(auth(c.token))).body;
      const res = await ctx.http.post('/api/scanner/scan').set(auth(scanner.token)).send({ payload: t.qrPayload, deviceId: 'gate-phone-1' });
      expect(res.body.result).toBe('NOT_TODAY');
      expect((await ctx.prisma.ticket.findUniqueOrThrow({ where: { id: t.id } })).status).toBe('VALID');
    });

    it('rejects scans of cancelled tickets', async () => {
      const c = await createVerifiedCustomer(ctx);
      const booking = await buySeats(ctx, c.token, sc.showtimeId, [sc.seats.C40]);
      const [t] = (await ctx.http.get(`/api/tickets/booking/${booking.id}`).set(auth(c.token))).body;
      await ctx.http.post(`/api/bookings/${booking.id}/cancel`).set(auth(clerk.token)).send({ reason: 'counter', refundDestination: 'ORIGINAL_METHOD' });
      const res = await ctx.http.post('/api/scanner/scan').set(auth(scanner.token)).send({ payload: t.qrPayload, deviceId: 'gate-phone-1' });
      expect(res.body.result).toBe('CANCELLED');
    });
  });

  describe('Cinema-initiated showtime cancellation', () => {
    it('cancels every booking with wallet credit for customers and refunds for walk-ins', async () => {
      const other = await createScenario(ctx, sa, { startsInHours: 30 });
      const c = await createVerifiedCustomer(ctx);
      const online = await buySeats(ctx, c.token, other.showtimeId, [other.seats.A1]);
      const walkIn = await ctx.http
        .post('/api/box-office/bookings')
        .set(auth(clerk.token))
        .send({ showtimeId: other.showtimeId, seatIds: [other.seats.A2], customerName: 'Walk', customerPhone: '+963933000000', paymentMethod: 'CASH' });
      const res = await ctx.http.post(`/api/showtimes/${other.showtimeId}/cancel`).set(auth(sa)).send({ reason: 'Projector failure', resolution: 'WALLET_CREDIT' });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ cancelledBookings: 2, walletCredited: online.total, refunded: walkIn.body.total });
      expect((await ctx.http.get('/api/wallet').set(auth(c.token))).body.balance).toBe(online.total);
      const st = await ctx.prisma.showtime.findUniqueOrThrow({ where: { id: other.showtimeId } });
      expect(st.status).toBe('CANCELLED');
      const b = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: walkIn.body.id }, include: { refunds: true } });
      expect(b).toMatchObject({ status: 'CANCELLED', cancelSource: 'SHOWTIME_CANCELLATION' });
      expect(b.refunds[0]).toMatchObject({ destination: 'CASH', amount: walkIn.body.total });
    });
  });
});
