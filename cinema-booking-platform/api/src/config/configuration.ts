/**
 * Typed, validated configuration loaded from environment variables.
 * Secrets are only ever read here and never serialised into API responses.
 */
export interface AppConfig {
  env: 'development' | 'test' | 'production';
  port: number;
  apiPrefix: string;
  appUrl: string;
  corsOrigins: string[];
  trustProxy: boolean;
  swaggerEnabled: boolean;
  jobsEnabled: boolean;
  jwt: { accessSecret: string; accessTtlSeconds: number; refreshTtlDays: number };
  otp: { secret: string; devEcho: boolean };
  throttle: { ttlMs: number; limit: number };
  google: { clientId?: string };
  smtp: { host?: string; port: number; secure: boolean; user?: string; pass?: string; from: string };
  sms: { provider: 'mock' | 'http'; httpUrl?: string; httpToken?: string; sender?: string };
  storage: { driver: 'local'; localDir: string; publicBaseUrl: string; maxImageMb: number; maxVideoMb: number };
  payments: {
    shamCash: { apiBaseUrl?: string; merchantId?: string; apiKey?: string; webhookSecret?: string; mock: boolean };
  };
  backups: { dir: string; encryptionKey?: string; pgDumpPath: string; pgRestorePath: string; psqlPath: string };
  /** Used to encrypt SMTP/SMS secrets stored in the settings table (falls back to the backup key). */
  secrets: { encryptionKey?: string };
  databaseUrl: string;
}

const bool = (v: string | undefined, def: boolean): boolean =>
  v === undefined || v === '' ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
const int = (v: string | undefined, def: number): number => {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : def;
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = (env.NODE_ENV ?? 'development') as AppConfig['env'];
  const isProd = nodeEnv === 'production';

  const required = (key: string, devFallback?: string): string => {
    const value = env[key];
    if (value && value.length > 0) return value;
    if (!isProd && devFallback !== undefined) return devFallback;
    throw new Error(`Missing required environment variable: ${key}`);
  };

  const accessSecret = required('JWT_ACCESS_SECRET', 'dev-only-insecure-access-secret-change-me');
  const otpSecret = required('OTP_SECRET', 'dev-only-insecure-otp-secret-change-me');
  if (isProd && (accessSecret.length < 32 || otpSecret.length < 32)) {
    throw new Error('JWT_ACCESS_SECRET and OTP_SECRET must be at least 32 characters in production');
  }

  const appUrl = env.APP_URL ?? 'http://localhost:5173';
  const cfg: AppConfig = {
    env: nodeEnv,
    port: int(env.PORT, 3000),
    apiPrefix: env.API_PREFIX ?? 'api',
    appUrl,
    corsOrigins: (env.CORS_ORIGINS ?? appUrl)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    trustProxy: bool(env.TRUST_PROXY, false),
    swaggerEnabled: bool(env.SWAGGER_ENABLED, !isProd),
    jobsEnabled: bool(env.JOBS_ENABLED, true),
    databaseUrl: required('DATABASE_URL'),
    jwt: {
      accessSecret,
      accessTtlSeconds: int(env.JWT_ACCESS_TTL_SECONDS, 900),
      refreshTtlDays: int(env.REFRESH_TOKEN_TTL_DAYS, 30),
    },
    // The dev echo (returning OTP codes in API responses) can never be enabled in production.
    otp: { secret: otpSecret, devEcho: !isProd && bool(env.OTP_DEV_ECHO, false) },
    throttle: { ttlMs: int(env.THROTTLE_TTL_MS, 60_000), limit: int(env.THROTTLE_LIMIT, 300) },
    google: { clientId: env.GOOGLE_CLIENT_ID || undefined },
    smtp: {
      host: env.SMTP_HOST || undefined,
      port: int(env.SMTP_PORT, 587),
      secure: bool(env.SMTP_SECURE, false),
      user: env.SMTP_USER || undefined,
      pass: env.SMTP_PASS || undefined,
      from: env.MAIL_FROM ?? 'Salamiyah Cinema <no-reply@salamiyah.local>',
    },
    sms: {
      provider: env.SMS_PROVIDER === 'http' ? 'http' : 'mock',
      httpUrl: env.SMS_HTTP_URL || undefined,
      httpToken: env.SMS_HTTP_TOKEN || undefined,
      sender: env.SMS_SENDER || undefined,
    },
    storage: {
      driver: 'local',
      localDir: env.STORAGE_LOCAL_DIR ?? './storage/uploads',
      publicBaseUrl: env.STORAGE_PUBLIC_BASE_URL ?? '/uploads',
      maxImageMb: int(env.UPLOAD_MAX_IMAGE_MB, 5),
      maxVideoMb: int(env.UPLOAD_MAX_VIDEO_MB, 200),
    },
    payments: {
      shamCash: {
        apiBaseUrl: env.SHAM_CASH_API_BASE_URL || undefined,
        merchantId: env.SHAM_CASH_MERCHANT_ID || undefined,
        apiKey: env.SHAM_CASH_API_KEY || undefined,
        webhookSecret: env.SHAM_CASH_WEBHOOK_SECRET || undefined,
        // No official Sham Cash merchant API is available yet, so a built-in simulation stands
        // in for it by default — it lets checkout, box-office sales and tickets be exercised
        // end to end. Once real SHAM_CASH_* credentials are set above, the gateway automatically
        // switches to the real HTTP integration; set SHAM_CASH_MOCK=false to disable the
        // simulation without configuring real credentials (online Sham Cash then reports as
        // unavailable, same as before this flag existed).
        mock: env.SHAM_CASH_MOCK !== 'false',
      },
    },
    backups: {
      dir: env.BACKUP_DIR ?? './storage/backups',
      encryptionKey: env.BACKUP_ENCRYPTION_KEY || undefined,
      pgDumpPath: env.PG_DUMP_PATH ?? 'pg_dump',
      pgRestorePath: env.PG_RESTORE_PATH ?? 'pg_restore',
      psqlPath: env.PSQL_PATH ?? 'psql',
    },
    secrets: { encryptionKey: env.SETTINGS_ENCRYPTION_KEY || env.BACKUP_ENCRYPTION_KEY || undefined },
  };
  return cfg;
}

export const APP_CONFIG = Symbol('APP_CONFIG');
