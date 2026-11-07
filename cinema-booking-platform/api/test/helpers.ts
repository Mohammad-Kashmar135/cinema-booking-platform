import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/bootstrap';
import { APP_CONFIG, AppConfig } from '../src/config/configuration';
import { DEFAULT_HALL_LAYOUT } from '../src/modules/halls/layout';
import { ShamCashGateway } from '../src/modules/payments/gateway/sham-cash.gateway';
import { PrismaService } from '../src/prisma/prisma.service';
import { fakeGateway } from './fake-gateway';

export interface Ctx {
  app: NestExpressApplication;
  http: ReturnType<typeof request>;
  prisma: PrismaService;
}

export async function createApp(): Promise<Ctx> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).overrideProvider(ShamCashGateway).useValue(fakeGateway).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error'] });
  configureApp(app, app.get<AppConfig>(APP_CONFIG));
  await app.init();
  return { app, http: request(app.getHttpServer()), prisma: app.get(PrismaService) };
}

export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
export const uniq = () => randomUUID().slice(0, 8);

export async function login(ctx: Ctx, identifier: string, password: string): Promise<string> {
  const res = await ctx.http.post('/api/auth/login').send({ identifier, password });
  if (res.status !== 200) throw new Error(`login failed ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.accessToken as string;
}

export const loginSuperAdmin = (ctx: Ctx) => login(ctx, 'root@test.local', 'RootPass123');

/** Registers a customer and verifies the email with the dev-echoed OTP. */
export async function createVerifiedCustomer(ctx: Ctx, tag = uniq()) {
  const email = `cust-${tag}@test.local`;
  const password = 'Customer123';
  const reg = await ctx.http.post('/api/auth/register').send({ name: `Customer ${tag}`, email, password, preferredLanguage: 'en' });
  if (reg.status !== 201) throw new Error(`register failed ${reg.status} ${JSON.stringify(reg.body)}`);
  const token = reg.body.accessToken as string;
  const code = reg.body.verification.devCode as string;
  const ver = await ctx.http.post('/api/auth/verify/confirm').set(auth(token)).send({ channel: 'EMAIL', code });
  if (ver.status !== 200) throw new Error(`verify failed ${ver.status} ${JSON.stringify(ver.body)}`);
  return { id: reg.body.user.id as string, email, password, token };
}

/** Creates a STAFF_SCANNER account (the only staff role) through the Super Admin API. */
export async function createStaff(ctx: Ctx, saToken: string) {
  const email = `staff-${uniq()}@test.local`;
  const password = 'StaffPass123';
  const res = await ctx.http.post('/api/admin/staff').set(auth(saToken)).send({ name: 'Staff', email, password });
  if (res.status !== 201) throw new Error(`staff create failed ${res.status} ${JSON.stringify(res.body)}`);
  return { id: res.body.id as string, email, token: await login(ctx, email, password) };
}

/**
 * Creates an isolated hall (default 320-seat layout), a published bookable movie and one showtime.
 * Each test file gets its own hall so seat maps and overlap checks never interfere.
 */
export async function createScenario(ctx: Ctx, saToken: string, opts: { startsInHours?: number; durationMinutes?: number } = {}) {
  const tag = uniq().toUpperCase();
  const hall = await ctx.http
    .post('/api/halls')
    .set(auth(saToken))
    .send({ code: `H-${tag}`, nameEn: `Hall ${tag}`, nameAr: `قاعة ${tag}`, levels: DEFAULT_HALL_LAYOUT });
  if (hall.status !== 201) throw new Error(`hall failed ${hall.status} ${JSON.stringify(hall.body)}`);
  const movie = await ctx.http
    .post('/api/movies')
    .set(auth(saToken))
    .send({ title: `Movie ${tag}`, titleAr: `فيلم ${tag}`, description: 'E2E movie', durationMinutes: opts.durationMinutes ?? 100, status: 'AVAILABLE' });
  if (movie.status !== 201) throw new Error(`movie failed ${movie.status} ${JSON.stringify(movie.body)}`);
  await ctx.http.post(`/api/movies/${movie.body.id}/publish`).set(auth(saToken)).send({ isPublished: true });
  const format = (await ctx.prisma.screeningFormat.findUniqueOrThrow({ where: { code: '2D' } })).id;
  // Mirror the production configuration: Balcony seats cost more than the Ground Floor.
  const balcony = hall.body.levels.find((l: { code: string }) => l.code === 'BALCONY');
  await ctx.http.post('/api/showtimes/price-rules').set(auth(saToken)).send({ formatId: format, levelId: balcony.id, amount: 65_000 });
  const startsAt = new Date(Date.now() + (opts.startsInHours ?? 6) * 3_600_000);
  const st = await ctx.http
    .post('/api/showtimes')
    .set(auth(saToken))
    .send({ movieId: movie.body.id, hallId: hall.body.id, formatId: format, startsAt: startsAt.toISOString(), cleaningBufferMin: 20 });
  if (st.status !== 201) throw new Error(`showtime failed ${st.status} ${JSON.stringify(st.body)}`);
  const seatMap = await ctx.http.get(`/api/showtimes/${st.body.id}/seats`);
  const seats: Record<string, string> = {};
  for (const level of seatMap.body.levels) for (const sec of level.sections) for (const s of sec.seats) seats[s.label] = s.id;
  return { hallId: hall.body.id as string, movieId: movie.body.id as string, showtimeId: st.body.id as string, formatId: format, seats, startsAt };
}

/** Ends an online payment the way the (fake) provider would: the backend still verifies it itself. */
export async function settlePayment(ctx: Ctx, paymentId: string, outcome: 'SUCCEEDED' | 'FAILED') {
  const p = await ctx.prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  fakeGateway.settle(p.providerRef!, outcome);
}

/** Full online purchase through the fake Sham Cash provider. */
export async function buySeats(ctx: Ctx, token: string, showtimeId: string, seatIds: string[]) {
  const hold = await ctx.http.post('/api/bookings').set(auth(token)).send({ showtimeId, seatIds });
  if (hold.status !== 201) throw new Error(`hold failed ${hold.status} ${JSON.stringify(hold.body)}`);
  const co = await ctx.http.post(`/api/bookings/${hold.body.id}/checkout`).set(auth(token)).send({ method: 'SHAM_CASH' });
  await settlePayment(ctx, co.body.paymentId, 'SUCCEEDED');
  const v = await ctx.http.post(`/api/bookings/${hold.body.id}/payments/${co.body.paymentId}/verify`).set(auth(token));
  if (v.body.status !== 'CONFIRMED') throw new Error(`purchase failed ${JSON.stringify(v.body)}`);
  return v.body.booking;
}
