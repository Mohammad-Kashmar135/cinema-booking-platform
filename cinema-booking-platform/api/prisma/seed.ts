/* eslint-disable no-console */
/**
 * Repeatable seed (safe to run multiple times):
 *  - roles, permission catalogue and staff-role defaults
 *  - the Super Admin account (from SEED_SUPERADMIN_* env vars)
 *  - the 320-seat hall: Ground Floor A1–A90, B1–B90, C1–C90 (10 groups of 9 per row); Balcony D1-01–D1-17, D2-01–D2-17, D3-01–D3-16
 *  - the initial screening format (2D) with a higher Balcony price rule
 *  - default platform settings and notification templates
 *  - optional sample catalogue (SEED_SAMPLE_DATA=true): genres, movies, showtimes, banners, promo, demo accounts
 */
import { NotificationChannel, NotificationType, Prisma, PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { PERMISSION_DEFINITIONS, ROLE_DEFAULT_PERMISSIONS, ROLE_DEFINITIONS, ROLES } from '../src/common/constants/rbac';
import { cinemaDay, cinemaDayStart } from '../src/common/utils/format';
import { DEFAULT_HALL_LAYOUT, expandLayout, layoutCapacity } from '../src/modules/halls/layout';
import { DEFAULT_CHANNELS, DEFAULT_TEMPLATES } from '../src/modules/notifications/notification.defaults';
import { DEFAULT_SETTINGS } from '../src/modules/settings/settings.defaults';

const prisma = new PrismaClient();
const isProd = process.env.NODE_ENV === 'production';

async function seedAccessControl() {
  for (const r of ROLE_DEFINITIONS) {
    await prisma.role.upsert({ where: { code: r.code }, create: { ...r, isSystem: true }, update: { nameEn: r.nameEn, nameAr: r.nameAr } });
  }
  for (const p of PERMISSION_DEFINITIONS) {
    await prisma.permission.upsert({ where: { code: p.code }, create: p, update: { group: p.group, descriptionEn: p.descriptionEn, descriptionAr: p.descriptionAr } });
  }
  for (const [roleCode, perms] of Object.entries(ROLE_DEFAULT_PERMISSIONS)) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code: roleCode } });
    const existing = await prisma.rolePermission.count({ where: { roleId: role.id } });
    if (existing > 0) continue; // keep Super Admin customisations
    for (const code of perms ?? []) {
      const perm = await prisma.permission.findUniqueOrThrow({ where: { code } });
      await prisma.rolePermission.create({ data: { roleId: role.id, permissionId: perm.id } });
    }
  }
  console.log(`✔ roles (${ROLE_DEFINITIONS.length}) and permissions (${PERMISSION_DEFINITIONS.length})`);
}

async function upsertUser(opts: { email: string; phone?: string; name: string; password: string; roles: string[]; permissions?: string[] }) {
  const existing = await prisma.user.findUnique({ where: { email: opts.email } });
  if (existing) return existing;
  const user = await prisma.user.create({
    data: {
      name: opts.name,
      email: opts.email,
      phone: opts.phone,
      passwordHash: await bcrypt.hash(opts.password, 12),
      passwordChangedAt: new Date(),
      emailVerifiedAt: new Date(),
      phoneVerifiedAt: opts.phone ? new Date() : null,
      preferredLanguage: 'ar',
    },
  });
  for (const code of opts.roles) {
    const role = await prisma.role.findUniqueOrThrow({ where: { code } });
    await prisma.userRole.create({ data: { userId: user.id, roleId: role.id } });
  }
  for (const code of opts.permissions ?? []) {
    const perm = await prisma.permission.findUniqueOrThrow({ where: { code } });
    await prisma.userPermission.create({ data: { userId: user.id, permissionId: perm.id } });
  }
  if (opts.roles.includes(ROLES.CUSTOMER)) await prisma.wallet.create({ data: { userId: user.id } });
  return user;
}

async function seedSuperAdmin() {
  const email = (process.env.SEED_SUPERADMIN_EMAIL ?? 'superadmin@salamiyah.local').toLowerCase();
  const password = process.env.SEED_SUPERADMIN_PASSWORD;
  if (!password && isProd) throw new Error('SEED_SUPERADMIN_PASSWORD is required in production');
  const user = await upsertUser({
    email,
    phone: process.env.SEED_SUPERADMIN_PHONE || undefined,
    name: process.env.SEED_SUPERADMIN_NAME ?? 'Super Admin',
    password: password ?? 'ChangeMe123!',
    roles: [ROLES.SUPER_ADMIN],
  });
  console.log(`✔ super admin ${user.email}${password ? '' : ' (dev default password "ChangeMe123!" — change it!)'}`);
}

async function seedHall() {
  let hall = await prisma.hall.findUnique({ where: { code: 'HALL-1' } });
  if (!hall) {
    hall = await prisma.hall.create({ data: { code: 'HALL-1', nameEn: 'Hall 1', nameAr: 'القاعة 1' } });
    for (const level of expandLayout(DEFAULT_HALL_LAYOUT)) {
      const lv = await prisma.hallLevel.create({ data: { hallId: hall.id, code: level.code, nameEn: level.nameEn, nameAr: level.nameAr, sortOrder: level.sortOrder } });
      for (const section of level.sections) {
        const sec = await prisma.hallSection.create({ data: { levelId: lv.id, code: section.code, nameEn: section.nameEn, nameAr: section.nameAr, sortOrder: section.sortOrder } });
        await prisma.seat.createMany({
          data: section.seats.map((s) => ({ hallId: hall!.id, levelId: lv.id, sectionId: sec.id, label: s.label, number: s.number, sortOrder: s.sortOrder })),
        });
      }
    }
  }
  // Idempotent top-up for halls created with an older layout (e.g. before the 90-seat rows): adds any
  // missing seat by label and never deletes or renumbers existing ones. The Balcony is never touched.
  const groundSections = await prisma.hallSection.findMany({ where: { level: { hallId: hall.id, code: 'GROUND' } }, include: { level: true } });
  for (const level of expandLayout(DEFAULT_HALL_LAYOUT).filter((l) => l.code === 'GROUND')) {
    for (const section of level.sections) {
      const sec = groundSections.find((g) => g.code === section.code);
      if (!sec) continue;
      await prisma.seat.createMany({
        data: section.seats.map((x) => ({ hallId: hall!.id, levelId: sec.levelId, sectionId: sec.id, label: x.label, number: x.number, sortOrder: x.sortOrder })),
        skipDuplicates: true,
      });
    }
  }
  const seats = await prisma.seat.count({ where: { hallId: hall.id } });
  const expected = layoutCapacity(DEFAULT_HALL_LAYOUT);
  if (seats !== expected) throw new Error(`Hall seat count mismatch: ${seats} != ${expected}`);
  console.log(`✔ hall ${hall.code}: ${seats} seats (Ground 270 + Balcony 50)`);
  return hall;
}

async function seedFormatAndPricing(hallId: string) {
  const format = await prisma.screeningFormat.upsert({
    where: { code: '2D' },
    create: { code: '2D', nameEn: 'Standard 2D', nameAr: 'عرض ثنائي الأبعاد', basePrice: 50_000 },
    update: {},
  });
  const balcony = await prisma.hallLevel.findUniqueOrThrow({ where: { hallId_code: { hallId, code: 'BALCONY' } } });
  const rule = await prisma.priceRule.findFirst({ where: { formatId: format.id, levelId: balcony.id, movieId: null, showtimeId: null } });
  if (!rule) await prisma.priceRule.create({ data: { formatId: format.id, levelId: balcony.id, amount: 65_000, note: 'Balcony premium' } });
  console.log(`✔ format ${format.code} (base ${format.basePrice} SYP, balcony 65000 SYP)`);
  return format;
}

async function seedSettingsAndTemplates() {
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await prisma.setting.upsert({ where: { key }, create: { key, value: value as Prisma.InputJsonValue }, update: {} });
  }
  for (const type of Object.keys(DEFAULT_CHANNELS) as NotificationType[]) {
    await prisma.notificationTypeConfig.upsert({ where: { type }, create: { type, enabled: true, channels: DEFAULT_CHANNELS[type] }, update: {} });
  }
  for (const [type, t] of Object.entries(DEFAULT_TEMPLATES)) {
    for (const channel of ['EMAIL', 'IN_APP'] as NotificationChannel[]) {
      await prisma.notificationTemplate.upsert({
        where: { type_channel: { type: type as NotificationType, channel } },
        create: { type: type as NotificationType, channel, ...t },
        update: {},
      });
    }
  }
  console.log('✔ settings and notification templates');
}

/** Generates a simple branded SVG poster so the sample catalogue looks finished offline. */
function posterSvg(title: string, subtitle: string, c1: string, c2: string): string {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
  const words = title.toUpperCase().split(' ');
  const lines = words.reduce<string[]>((acc, w) => {
    const last = acc[acc.length - 1];
    if (last && (last + ' ' + w).length <= 12) acc[acc.length - 1] = `${last} ${w}`;
    else acc.push(w);
    return acc;
  }, []);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="900" viewBox="0 0 600 900">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
<radialGradient id="v" cx="0.5" cy="0.35" r="0.8"><stop offset="0.4" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.75"/></radialGradient></defs>
<rect width="600" height="900" fill="url(#g)"/><circle cx="420" cy="260" r="210" fill="#fff" opacity="0.07"/><circle cx="160" cy="600" r="260" fill="#000" opacity="0.18"/>
<rect width="600" height="900" fill="url(#v)"/>
${lines.map((l, i) => `<text x="44" y="${640 + i * 70 - (lines.length - 1) * 35}" font-family="Impact,Arial Black,sans-serif" font-size="68" fill="#fff" letter-spacing="2">${esc(l)}</text>`).join('')}
<rect x="44" y="760" width="64" height="5" fill="#e50914"/>
<text x="44" y="810" font-family="Arial,sans-serif" font-size="26" fill="#ddd">${esc(subtitle)}</text></svg>`;
}

async function seedSamples(hallId: string, formatId: string) {
  if ((await prisma.movie.count()) > 0) {
    console.log('• sample catalogue skipped (movies already exist)');
    return;
  }
  const genres = [
    ['action', 'Action', 'أكشن'],
    ['drama', 'Drama', 'دراما'],
    ['comedy', 'Comedy', 'كوميديا'],
    ['sci-fi', 'Sci-Fi', 'خيال علمي'],
    ['animation', 'Animation', 'رسوم متحركة'],
    ['thriller', 'Thriller', 'إثارة'],
    ['family', 'Family', 'عائلي'],
    ['history', 'History', 'تاريخي'],
  ];
  const g: Record<string, string> = {};
  for (const [slug, nameEn, nameAr] of genres) g[slug] = (await prisma.genre.upsert({ where: { slug }, create: { slug, nameEn, nameAr }, update: {} })).id;

  const dir = resolve(process.env.STORAGE_LOCAL_DIR ?? './storage/uploads', 'posters');
  mkdirSync(dir, { recursive: true });
  const base = (process.env.STORAGE_PUBLIC_BASE_URL ?? '/uploads').replace(/\/$/, '');

  const movies = [
    { title: 'Desert Echoes', titleAr: 'أصداء الصحراء', genres: ['drama', 'history'], dur: 128, rating: 'PG-13', lang: 'Arabic', status: 'AVAILABLE', colors: ['#7a2e0e', '#e0a458'], desc: 'A caravan guide returns to the ancient city of his childhood to uncover a family secret buried beneath the sands.', descAr: 'يعود دليل قوافل إلى المدينة القديمة التي نشأ فيها ليكشف سراً عائلياً مدفوناً تحت الرمال.' },
    { title: 'Neon Harbor', titleAr: 'ميناء النيون', genres: ['action', 'thriller'], dur: 116, rating: 'PG-13', lang: 'English', status: 'AVAILABLE', colors: ['#120b3d', '#e50914'], desc: 'A retired smuggler is pulled into one last job when the harbor’s new syndicate threatens her neighborhood.', descAr: 'تُجبر مهرّبة متقاعدة على مهمة أخيرة حين تهدد عصابة جديدة حيّها في الميناء.' },
    { title: 'Orbit of Us', titleAr: 'مدارنا', genres: ['sci-fi', 'drama'], dur: 141, rating: 'PG', lang: 'English', status: 'AVAILABLE', colors: ['#03132b', '#2d7dd2'], desc: 'Two engineers on a failing orbital station must choose between rescue and the discovery of a lifetime.', descAr: 'على محطة مدارية متعطلة، يجب على مهندسَين الاختيار بين النجاة واكتشاف العمر.' },
    { title: 'Jasmine Street', titleAr: 'شارع الياسمين', genres: ['comedy', 'family'], dur: 98, rating: 'G', lang: 'Arabic', status: 'AVAILABLE', colors: ['#1d4d3a', '#f4d35e'], desc: 'Neighbours on a Damascus street compete in a chaotic cooking contest that brings the whole quarter together.', descAr: 'يتنافس جيران في أحد شوارع دمشق في مسابقة طبخ فوضوية تجمع الحي بأكمله.' },
    { title: 'The Paper Lantern', titleAr: 'الفانوس الورقي', genres: ['animation', 'family'], dur: 92, rating: 'G', lang: 'Arabic', status: 'COMING_SOON', colors: ['#3a0d4f', '#ff8c42'], desc: 'A curious girl follows a magical lantern through the alleys of an old city on the night before Eid.', descAr: 'تتبع فتاة فضولية فانوساً سحرياً عبر أزقة مدينة قديمة في ليلة العيد.' },
    { title: 'Iron Tide', titleAr: 'المد الحديدي', genres: ['action', 'sci-fi'], dur: 133, rating: 'PG-13', lang: 'English', status: 'COMING_SOON', colors: ['#1b1b1b', '#9aa5b1'], desc: 'When the sea walls fail, a coastal city’s last mech pilot must hold the line.', descAr: 'حين تنهار الأسوار البحرية، على آخر قائد آلي في المدينة الساحلية الصمود.' },
  ] as const;

  const today = cinemaDay(new Date());
  const created: { id: string; dur: number; status: string }[] = [];
  for (const [i, m] of movies.entries()) {
    const file = `sample-${i + 1}.svg`;
    writeFileSync(join(dir, file), posterSvg(m.title, m.titleAr, m.colors[0], m.colors[1]));
    const release = new Date(cinemaDayStart(today).getTime() + (m.status === 'AVAILABLE' ? -7 - i : 14 + i * 7) * 86_400_000);
    const movie = await prisma.movie.create({
      data: {
        title: m.title,
        titleAr: m.titleAr,
        originalTitle: m.title,
        description: m.desc,
        descriptionAr: m.descAr,
        durationMinutes: m.dur,
        director: ['Rami Haddad', 'Lena Kovac', 'Omar Saleh', 'Maya Nasser', 'Yusuf Daher', 'Ava Brooks'][i],
        cast: ['Actor One', 'Actor Two', 'Actor Three'],
        ageRating: m.rating,
        originalLanguage: m.lang,
        audioLanguage: m.lang,
        subtitleLanguages: m.lang === 'English' ? ['Arabic'] : ['English'],
        releaseDate: release,
        status: m.status,
        isPublished: true,
        publishedAt: new Date(),
        posterUrl: `${base}/posters/${file}`,
        genres: { create: m.genres.map((s) => ({ genreId: g[s] })) },
        media: { create: [{ type: 'POSTER', url: `${base}/posters/${file}` }] },
      },
    });
    created.push({ id: movie.id, dur: m.dur, status: m.status });
  }

  // Seven days of non-overlapping showtimes (start times in cinema-local time).
  const available = created.filter((c) => c.status === 'AVAILABLE');
  const slots = [13 * 60, 16 * 60 + 15, 19 * 60, 22 * 60];
  let count = 0;
  for (let d = 0; d < 7; d++) {
    const dayStart = cinemaDayStart(today).getTime() + d * 86_400_000;
    for (const [si, minutes] of slots.entries()) {
      const movie = available[(d + si) % available.length];
      const startsAt = new Date(dayStart + minutes * 60_000);
      if (startsAt <= new Date(Date.now() + 30 * 60_000)) continue;
      const endsAt = new Date(startsAt.getTime() + movie.dur * 60_000);
      await prisma.showtime.create({
        data: { movieId: movie.id, hallId, formatId, startsAt, endsAt, cleaningBufferMin: 20, blockedUntil: new Date(endsAt.getTime() + 20 * 60_000), bookingCutoffMin: 15 },
      });
      count++;
    }
  }

  await prisma.banner.createMany({
    data: [
      { titleEn: 'Now showing: Orbit of Us', titleAr: 'يُعرض الآن: مدارنا', descriptionEn: 'Book the balcony for the best view of space.', descriptionAr: 'احجز في البلكون لأفضل إطلالة على الفضاء.', imageUrl: `${base}/posters/sample-3.svg`, zone: 'HERO', movieId: available[2].id, sortOrder: 0 },
      { titleEn: 'Family night: Jasmine Street', titleAr: 'سهرة عائلية: شارع الياسمين', descriptionEn: 'Laugh together this weekend.', descriptionAr: 'اضحكوا معاً في عطلة نهاية الأسبوع.', imageUrl: `${base}/posters/sample-4.svg`, zone: 'HERO', movieId: available[3].id, sortOrder: 1 },
      { titleEn: 'Use code WELCOME10', titleAr: 'استخدم الرمز WELCOME10', descriptionEn: '10% off your first booking.', descriptionAr: 'خصم 10% على حجزك الأول.', imageUrl: `${base}/posters/sample-2.svg`, zone: 'HOME_MIDDLE', sortOrder: 0 },
    ],
  });
  await prisma.promoCode.upsert({
    where: { code: 'WELCOME10' },
    create: { code: 'WELCOME10', type: 'PERCENTAGE', value: 10, startsAt: new Date(), endsAt: new Date(Date.now() + 90 * 86_400_000), maxTotalUses: 500, maxUsesPerUser: 1, minBookingValue: 50_000 },
    update: {},
  });
  await prisma.discount.create({
    data: { nameEn: 'Matinee 15%', nameAr: 'خصم العرض النهاري 15%', type: 'PERCENTAGE', value: 15, movieId: available[3].id, startsAt: new Date(), endsAt: new Date(Date.now() + 30 * 86_400_000), minBookingValue: 0 },
  });

  if (!isProd) {
    await upsertUser({ email: 'clerk@salamiyah.local', name: 'Demo Staff', password: 'Staff12345', roles: [ROLES.STAFF_SCANNER] });
    await upsertUser({ email: 'customer@salamiyah.local', phone: '+963944000111', name: 'Demo Customer', password: 'Customer123', roles: [ROLES.CUSTOMER] });
    console.log('✔ demo accounts: clerk@salamiyah.local / Staff12345 (STAFF_SCANNER), customer@salamiyah.local / Customer123');
  }
  console.log(`✔ sample catalogue: ${movies.length} movies, ${count} showtimes, 3 banners, promo WELCOME10`);
}

async function main() {
  await seedAccessControl();
  await seedSuperAdmin();
  const hall = await seedHall();
  const format = await seedFormatAndPricing(hall.id);
  await seedSettingsAndTemplates();
  if ((process.env.SEED_SAMPLE_DATA ?? (isProd ? 'false' : 'true')) === 'true') await seedSamples(hall.id, format.id);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
