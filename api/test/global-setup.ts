/* eslint-disable no-console */
import { execSync } from 'node:child_process';
import { PrismaClient } from '@prisma/client';

/**
 * Prepares the isolated E2E database: applies migrations, wipes all data (the audit-log
 * immutability trigger is disabled only for this test reset) and runs the core seed
 * (roles, permissions, Super Admin, 320-seat hall, format, settings) without sample data.
 */
export default async function globalSetup(): Promise<void> {
  const url = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/cinema_booking_test?schema=public';
  if (!/test/i.test(url)) throw new Error('Refusing to run E2E tests against a database whose name does not contain "test"');
  const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'test' };
  execSync('npx prisma migrate deploy', { env, stdio: 'pipe' });

  const prisma = new PrismaClient({ datasources: { db: { url } } });
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await prisma.$executeRawUnsafe('ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_truncate');
  await prisma.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(', ')} RESTART IDENTITY CASCADE`);
  await prisma.$executeRawUnsafe('ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_truncate');
  await prisma.$disconnect();

  execSync('npx ts-node prisma/seed.ts', {
    env: { ...env, SEED_SAMPLE_DATA: 'false', SEED_SUPERADMIN_EMAIL: 'root@test.local', SEED_SUPERADMIN_PASSWORD: 'RootPass123' },
    stdio: 'pipe',
  });
  console.log('\n[e2e] test database migrated, reset and seeded');
}
