/**
 * Environment for the E2E suite. Uses a dedicated database (TEST_DATABASE_URL), never the dev DB.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const base = process.env.TEST_DATABASE_URL ?? 'postgresql://postgres:postgres@localhost:5432/cinema_booking_test?schema=public';
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = base;
process.env.JWT_ACCESS_SECRET = 'test-access-secret-0123456789-abcdefghijklmnop';
process.env.OTP_SECRET = 'test-otp-secret-0123456789-abcdefghijklmnopqrs';
process.env.PAYMENT_MOCK_SECRET = 'test-mock-payment-secret';
process.env.PAYMENT_MOCK_ENABLED = 'true';
process.env.OTP_DEV_ECHO = 'true';
process.env.JOBS_ENABLED = 'false';
process.env.SWAGGER_ENABLED = 'false';
process.env.THROTTLE_LIMIT = '100000';
process.env.THROTTLE_AUTH_LIMIT = '100000';
process.env.THROTTLE_OTP_LIMIT = '100000';
process.env.THROTTLE_REFRESH_LIMIT = '100000';
process.env.APP_URL = 'http://localhost:5173';
process.env.SMTP_HOST = '';
process.env.GOOGLE_CLIENT_ID = '';
process.env.BACKUP_ENCRYPTION_KEY = 'test-backup-encryption-key-0123456789-abcdef';
process.env.BACKUP_DIR ??= mkdtempSync(join(tmpdir(), 'cinema-backups-'));
process.env.STORAGE_LOCAL_DIR ??= mkdtempSync(join(tmpdir(), 'cinema-uploads-'));
