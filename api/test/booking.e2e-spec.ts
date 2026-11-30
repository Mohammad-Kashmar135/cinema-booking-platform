import { auth, buySeats, createApp, createScenario, createStaff, createVerifiedCustomer, Ctx, loginSuperAdmin, settlePayment } from './helpers';

describe('Seat selection, holds, payments and tickets (e2e)', () => {
  let ctx: Ctx;
  let sa: string;
  let sc: Awaited<ReturnType<typeof createScenario>>;

  beforeAll(async () => {
    ctx = await createApp();
    sa = await loginSuperAdmin(ctx);
    sc = await createScenario(ctx, sa);
  });
  afterAll(async () => {
    await ctx.app.close();
  });

  it('exposes the 320-seat map split into Ground Floor (270) and Balcony (50) with balcony pricing', async () => {
    const res = await ctx.http.get(`/api/showtimes/${sc.showtimeId}/seats`);
    expect(res.status).toBe(200);
    const [ground, balcony] = res.body.levels;
    expect(ground.code).toBe('GROUND');
    expect(ground.sections.map((s: { code: string; seats: unknown[] }) => [s.code, s.seats.length])).toEqual([['A', 90], ['B', 90], ['C', 90]]);
    expect(balcony.sections.map((s: { code: string; seats: unknown[] }) => [s.code, s.seats.length])).toEqual([['D1', 17], ['D2', 17], ['D3', 16]]);
    expect(res.body.available).toBe(320);
    expect(ground.sections[0].seats[0].price).toBe(50_000);
  });

  it('prevents overlapping showtimes in the same hall (including the cleaning buffer)', async () => {
    const overlapStart = new Date(sc.startsAt.getTime() + 100 * 60_000 + 10 * 60_000); // during the cleaning buffer
    const res = await ctx.http
      .post('/api/showtimes')
      .set(auth(sa))
      .send({ movieId: sc.movieId, hallId: sc.hallId, formatId: sc.formatId, startsAt: overlapStart.toISOString() });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SHOWTIME_OVERLAP');

    // The database exclusion constraint is the last line of defence.
    await expect(
      ctx.prisma.showtime.create({
        data: { movieId: sc.movieId, hallId: sc.hallId, formatId: sc.formatId, startsAt: overlapStart, endsAt: new Date(overlapStart.getTime() + 3_600_000), blockedUntil: new Date(overlapStart.getTime() + 3_600_000) },
      }),
    ).rejects.toThrow();
  });

  it('requires authentication and a verified contact before booking', async () => {
    expect((await ctx.http.post('/api/bookings').send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A01] })).status).toBe(401);
    const reg = await ctx.http.post('/api/auth/register').send({ name: 'Unverified', email: `unv-${Date.now()}@test.local`, password: 'Secret123' });
    const res = await ctx.http.post('/api/bookings').set(auth(reg.body.accessToken)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A01] });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('CONTACT_NOT_VERIFIED');
  });

  it('holds seats across both levels with an immutable price snapshot and hold timer', async () => {
    const c = await createVerifiedCustomer(ctx);
    const res = await ctx.http.post('/api/bookings').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C10, sc.seats['D1-05']] });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING_PAYMENT');
    expect(res.body.seats.map((s: { seatLabel: string }) => s.seatLabel).sort()).toEqual(['C10', 'D1-05']);
    expect(res.body.subtotal).toBe(115_000);
    expect(res.body.serviceFee).toBe(2_000);
    expect(res.body.total).toBe(117_000);
    expect(res.body.priceSnapshot.seats).toHaveLength(2);
    const holdMs = new Date(res.body.holdExpiresAt).getTime() - Date.now();
    expect(holdMs).toBeGreaterThan(9 * 60_000);
    expect(holdMs).toBeLessThanOrEqual(10 * 60_000);

    const map = await ctx.http.get(`/api/showtimes/${sc.showtimeId}/seats`);
    const c10 = map.body.levels[0].sections[2].seats.find((s: { label: string }) => s.label === 'C10');
    expect(c10.state).toBe('HELD');
  });

  it('never double-books a seat under concurrent requests', async () => {
    const customers = await Promise.all(Array.from({ length: 6 }, () => createVerifiedCustomer(ctx)));
    const results = await Promise.all(
      customers.map((c) => ctx.http.post('/api/bookings').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.B40, sc.seats.B41] })),
    );
    const ok = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409);
    expect(ok).toHaveLength(1);
    expect(conflicts).toHaveLength(5);
    conflicts.forEach((r) => expect(r.body.code).toBe('SEAT_UNAVAILABLE'));
    const active = await ctx.prisma.bookingSeat.count({ where: { showtimeId: sc.showtimeId, seatId: { in: [sc.seats.B40, sc.seats.B41] }, status: { in: ['HELD', 'SOLD'] } } });
    expect(active).toBe(2);
  });

  it('releases expired holds automatically', async () => {
    const c = await createVerifiedCustomer(ctx);
    const hold = await ctx.http.post('/api/bookings').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A05] });
    await ctx.prisma.booking.update({ where: { id: hold.body.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const bookings = ctx.app.get((await import('../src/modules/bookings/bookings.service')).BookingsService);
    await bookings.expireDueHolds();
    expect((await ctx.prisma.booking.findUniqueOrThrow({ where: { id: hold.body.id } })).status).toBe('EXPIRED');
    const late = await ctx.http.post(`/api/bookings/${hold.body.id}/checkout`).set(auth(c.token)).send({ method: 'SHAM_CASH' });
    expect(late.body.code).toBe('HOLD_EXPIRED');
    const other = await createVerifiedCustomer(ctx);
    expect((await ctx.http.post('/api/bookings').set(auth(other.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A05] })).status).toBe(201);
  });

  it('enforces the maximum seats per booking', async () => {
    const c = await createVerifiedCustomer(ctx);
    const seatIds = ['A60', 'A61', 'A62', 'A63', 'A64', 'A65', 'A66', 'A67', 'A68', 'A69', 'A70'].map((l) => sc.seats[l]);
    const res = await ctx.http.post('/api/bookings').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('MAX_SEATS_EXCEEDED');
  });

  it('suggests best available seats as a contiguous central block', async () => {
    const res = await ctx.http.get(`/api/bookings/best-seats/${sc.showtimeId}?count=4`);
    expect(res.status).toBe(200);
    expect(res.body.labels).toHaveLength(4);
    const nums = res.body.labels.map((l: string) => Number(l.slice(1)));
    expect(nums[3] - nums[0]).toBe(3);
    // Middle row, inside one of the two centre groups (5 → seats 37–45, 6 → seats 46–54): never split by an aisle.
    expect(res.body.labels.every((l: string) => l.startsWith('B'))).toBe(true);
    expect(new Set(nums.map((n: number) => Math.floor((n - 1) / 9) + 1)).size).toBe(1);
    expect([5, 6]).toContain(Math.floor((nums[0] - 1) / 9) + 1);
  });

  it('only issues tickets after backend payment verification (declined → no tickets)', async () => {
    const c = await createVerifiedCustomer(ctx);
    const hold = await ctx.http.post('/api/bookings').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A20] });
    const co = await ctx.http.post(`/api/bookings/${hold.body.id}/checkout`).set(auth(c.token)).send({ method: 'SHAM_CASH' });
    expect(co.body.status).toBe('PAYMENT_REQUIRED');

    // Verification before the provider recorded a result stays pending.
    const pending = await ctx.http.post(`/api/bookings/${hold.body.id}/payments/${co.body.paymentId}/verify`).set(auth(c.token));
    expect(pending.body.status).toBe('PENDING');

    const co2 = await ctx.http.post(`/api/bookings/${hold.body.id}/checkout`).set(auth(c.token)).send({ method: 'SHAM_CASH' });
    await settlePayment(ctx, co2.body.paymentId, 'FAILED');
    const declined = await ctx.http.post(`/api/bookings/${hold.body.id}/payments/${co2.body.paymentId}/verify`).set(auth(c.token));
    expect(declined.body.status).toBe('FAILED');
    expect(await ctx.prisma.ticket.count({ where: { bookingId: hold.body.id } })).toBe(0);

    const co3 = await ctx.http.post(`/api/bookings/${hold.body.id}/checkout`).set(auth(c.token)).send({ method: 'SHAM_CASH' });
    await settlePayment(ctx, co3.body.paymentId, 'SUCCEEDED');
    const ok = await ctx.http.post(`/api/bookings/${hold.body.id}/payments/${co3.body.paymentId}/verify`).set(auth(c.token));
    expect(ok.body.status).toBe('CONFIRMED');
    expect(ok.body.booking.tickets).toHaveLength(1);
  });

  it('issues one ticket with an independent unpredictable QR token per seat', async () => {
    const c = await createVerifiedCustomer(ctx);
    const booking = await buySeats(ctx, c.token, sc.showtimeId, [sc.seats.A30, sc.seats.A31, sc.seats['D2-01']]);
    const tickets = await ctx.http.get(`/api/tickets/booking/${booking.id}`).set(auth(c.token));
    expect(tickets.body).toHaveLength(3);
    const payloads = tickets.body.map((t: { qrPayload: string }) => t.qrPayload);
    expect(new Set(payloads).size).toBe(3);
    payloads.forEach((p: string) => {
      expect(p).toMatch(/^CBT1:[A-Za-z0-9_-]{32}$/);
      expect(p).not.toContain(c.email);
    });
    expect(tickets.body[0]).toMatchObject({ status: 'VALID', hall: expect.any(Object), level: expect.any(Object), row: expect.any(Object), seat: expect.any(String) });

    const pdf = await ctx.http.get(`/api/tickets/booking/${booking.id}/pdf`).set(auth(c.token));
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');

    const stranger = await createVerifiedCustomer(ctx);
    expect((await ctx.http.get(`/api/tickets/booking/${booking.id}`).set(auth(stranger.token))).status).toBe(404);
  });

  it('is a staff-only reservation at the counter: a customer cannot self-select it, only a box-office sale can, and staff later confirm the cash', async () => {
    const c = await createVerifiedCustomer(ctx);
    const hold = await ctx.http.post('/api/bookings').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C50] });
    // The customer's own checkout only ever accepts SHAM_CASH now — IN_CINEMA/PAY_AT_CINEMA is rejected.
    expect((await ctx.http.post(`/api/bookings/${hold.body.id}/checkout`).set(auth(c.token)).send({ method: 'IN_CINEMA' })).status).toBe(400);
    expect((await ctx.http.post(`/api/bookings/${hold.body.id}/checkout`).set(auth(c.token)).send({ method: 'PAY_AT_CINEMA' })).status).toBe(400);
    const released = await ctx.http.delete(`/api/bookings/${hold.body.id}/hold`).set(auth(c.token));
    expect(released.status).toBe(200);

    const staff = await createStaff(ctx, sa);
    const res = await ctx.http
      .post('/api/box-office/bookings')
      .set(auth(staff.token))
      .send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C50], customerName: 'Walk In', customerPhone: '0944123456', paymentMethod: 'PAY_AT_CINEMA' });
    expect(res.status).toBe(201);
    expect(res.body.status).toBe('PENDING_PAYMENT');
    const row = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(row.payAtVenue).toBe(true);
    expect(row.source).toBe('BOX_OFFICE');
    // ~5 minutes (default in-cinema hold setting).
    const mins = (row.holdExpiresAt!.getTime() - Date.now()) / 60_000;
    expect(mins).toBeGreaterThan(4);
    expect(mins).toBeLessThanOrEqual(5);

    // No payment was recorded and no tickets were issued yet.
    expect(await ctx.prisma.payment.count({ where: { bookingId: res.body.id } })).toBe(0);
    expect(await ctx.prisma.ticket.count({ where: { bookingId: res.body.id } })).toBe(0);

    const queue = await ctx.http.get('/api/box-office/awaiting-payment').set(auth(staff.token));
    expect(queue.body.map((b: { id: string }) => b.id)).toContain(res.body.id);

    const confirmed = await ctx.http.post(`/api/box-office/bookings/${res.body.id}/confirm-cash`).set(auth(staff.token)).send({ paymentMethod: 'CASH' });
    expect(confirmed.status).toBe(200);
    expect(confirmed.body.status).toBe('CONFIRMED');
    expect(confirmed.body.tickets).toHaveLength(1);
    const again = await ctx.http.post(`/api/box-office/bookings/${res.body.id}/confirm-cash`).set(auth(staff.token)).send({ paymentMethod: 'CASH' });
    expect(again.status).toBe(409);
  });

  it('releases an unpaid staff-reserved pay-at-the-cinema hold after the deadline', async () => {
    const staff = await createStaff(ctx, sa);
    const hold = await ctx.http
      .post('/api/box-office/bookings')
      .set(auth(staff.token))
      .send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C51], customerName: 'Walk In', customerPhone: '0944123456', paymentMethod: 'PAY_AT_CINEMA' });
    await ctx.prisma.booking.update({ where: { id: hold.body.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const bookings = ctx.app.get((await import('../src/modules/bookings/bookings.service')).BookingsService);
    await bookings.expireDueHolds();
    expect((await ctx.prisma.booking.findUniqueOrThrow({ where: { id: hold.body.id } })).status).toBe('EXPIRED');
    const other = await createVerifiedCustomer(ctx);
    expect((await ctx.http.post('/api/bookings').set(auth(other.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C51] })).status).toBe(201);
  });

  it('never double-sells a seat between a box-office sale and an online hold', async () => {
    const staff = await createStaff(ctx, sa);
    for (const label of ['C60', 'C61', 'C62', 'C63']) {
      const c = await createVerifiedCustomer(ctx);
      const [online, walkIn] = await Promise.all([
        ctx.http.post('/api/bookings').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats[label]] }),
        ctx.http.post('/api/box-office/bookings').set(auth(staff.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats[label]], customerName: 'Walk In', customerPhone: '0944123456', paymentMethod: 'CASH' }),
      ]);
      const statuses = [online.status, walkIn.status].sort();
      expect(statuses).toEqual([201, 409]);
      const active = await ctx.prisma.bookingSeat.count({ where: { showtimeId: sc.showtimeId, seatId: sc.seats[label], status: { in: ['HELD', 'SOLD'] } } });
      expect(active).toBe(1);
    }
  });

  it('does not expire a booking that was confirmed while the expiry job was running', async () => {
    const staff = await createStaff(ctx, sa);
    const hold = await ctx.http
      .post('/api/box-office/bookings')
      .set(auth(staff.token))
      .send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C64], customerName: 'Walk In', customerPhone: '0944123456', paymentMethod: 'PAY_AT_CINEMA' });
    await ctx.prisma.booking.update({ where: { id: hold.body.id }, data: { holdExpiresAt: new Date(Date.now() - 1000) } });
    const bookings = ctx.app.get((await import('../src/modules/bookings/bookings.service')).BookingsService);
    await Promise.all([
      bookings.expireDueHolds(),
      ctx.http.post(`/api/box-office/bookings/${hold.body.id}/confirm-cash`).set(auth(staff.token)).send({ paymentMethod: 'CASH' }),
    ]);
    const final = await ctx.prisma.booking.findUniqueOrThrow({ where: { id: hold.body.id }, include: { seats: true } });
    // Either the expiry won (seat released, booking expired) or the payment won (sold) — never a mix.
    if (final.status === 'CONFIRMED') expect(final.seats.every((s) => s.status === 'SOLD')).toBe(true);
    else expect(final.seats.every((s) => s.status !== 'SOLD')).toBe(true);
  });

  it('applies only the single best discount (no stacking) and enforces promo limits', async () => {
    const now = Date.now();
    await ctx.http.post('/api/discounts').set(auth(sa)).send({ nameEn: 'Small', nameAr: 'صغير', type: 'FIXED', value: 5_000, movieId: sc.movieId, startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 86_400_000).toISOString() });
    const promo = await ctx.http.post('/api/promo-codes').set(auth(sa)).send({ code: `BIG${now}`.slice(0, 20), type: 'PERCENTAGE', value: 20, startsAt: new Date(now - 60_000).toISOString(), endsAt: new Date(now + 86_400_000).toISOString(), maxTotalUses: 5, maxUsesPerUser: 1 });
    expect(promo.status).toBe(201);
    const c = await createVerifiedCustomer(ctx);
    const quote = await ctx.http.post('/api/bookings/quote').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C01, sc.seats.C02], promoCode: promo.body.code });
    expect(quote.body.subtotal).toBe(100_000);
    expect(quote.body.appliedDiscount).toMatchObject({ kind: 'PROMO_CODE', amount: 20_000 });
    expect(quote.body.discountAmount).toBe(20_000);
    const noPromo = await ctx.http.post('/api/bookings/quote').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C01, sc.seats.C02] });
    expect(noPromo.body.appliedDiscount).toMatchObject({ kind: 'DISCOUNT', amount: 5_000 });

    await buySeatsWithPromo(c.token, [sc.seats.C01], promo.body.code);
    const second = await ctx.http.post('/api/bookings/quote').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C03], promoCode: promo.body.code });
    expect(second.body.code).toBe('PROMO_USER_LIMIT');
    const invalid = await ctx.http.post('/api/bookings/quote').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.C03], promoCode: 'NOPE123' });
    expect(invalid.body.code).toBe('PROMO_INVALID');
  });

  async function buySeatsWithPromo(token: string, seatIds: string[], promoCode: string) {
    const hold = await ctx.http.post('/api/bookings').set(auth(token)).send({ showtimeId: sc.showtimeId, seatIds, promoCode });
    expect(hold.status).toBe(201);
    expect(hold.body.promoCode.code).toBe(promoCode);
    const co = await ctx.http.post(`/api/bookings/${hold.body.id}/checkout`).set(auth(token)).send({ method: 'SHAM_CASH' });
    await settlePayment(ctx, co.body.paymentId, 'SUCCEEDED');
    const v = await ctx.http.post(`/api/bookings/${hold.body.id}/payments/${co.body.paymentId}/verify`).set(auth(token));
    expect(v.body.status).toBe('CONFIRMED');
  }

  it('blocks seats per showtime and rejects them in bookings', async () => {
    const block = await ctx.http.post('/api/halls/seat-blocks').set(auth(sa)).send({ seatIds: [sc.seats.A79], showtimeId: sc.showtimeId, reason: 'Broken seat' });
    expect(block.status).toBe(201);
    const noScope = await ctx.http.post('/api/halls/seat-blocks').set(auth(sa)).send({ seatIds: [sc.seats.A78] });
    expect(noScope.body.code).toBe('BLOCK_SCOPE_REQUIRED');
    const c = await createVerifiedCustomer(ctx);
    const res = await ctx.http.post('/api/bookings').set(auth(c.token)).send({ showtimeId: sc.showtimeId, seatIds: [sc.seats.A79] });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('SEAT_BLOCKED');
  });

  it('creates in-app notifications after confirmation', async () => {
    const c = await createVerifiedCustomer(ctx);
    await buySeats(ctx, c.token, sc.showtimeId, [sc.seats.B01]);
    let types: string[] = [];
    for (let i = 0; i < 30 && !types.includes('TICKET_ISSUED'); i++) {
      await new Promise((r) => setTimeout(r, 200));
      const inbox = await ctx.http.get('/api/notifications').set(auth(c.token));
      types = inbox.body.items.map((n: { type: string }) => n.type);
    }
    expect(types).toEqual(expect.arrayContaining(['BOOKING_CONFIRMATION', 'PAYMENT_CONFIRMATION', 'TICKET_ISSUED']));
  });
});
