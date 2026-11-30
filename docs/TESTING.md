# Testing

The repository runs unit, integration-style HTTP, and browser-library tests. GitHub Actions repeats the same checks on every push to `main` and every pull request.

## Commands

```bash
# API — no database required
cd api
npm ci
npm run prisma:generate
npm run typecheck
npm run lint
npm run test:unit -- --runInBand
npm run build

# API E2E — requires PostgreSQL and matching pg_dump/pg_restore client tools
export TEST_DATABASE_URL="postgresql://cinema:<password>@localhost:5432/cinema_booking_test?schema=public"
npm run test:e2e

# Client
cd ../client
npm ci
npm run typecheck
npm run lint
npm test
npm run build
```

E2E tests refuse to run unless the database name contains `test`. Their global setup applies every migration, resets the isolated database, and seeds the system roles, permissions, Super Admin, 320-seat hall, format, settings, and notification templates without sample catalogue data.

Some E2E cases deliberately trigger PostgreSQL constraint errors—overlapping showtimes, concurrent seat holds, and audit-log mutations. Corresponding `prisma:error` messages in the test log are expected when the assertions pass.

## Coverage map

| Area | Verification |
|---|---|
| Authentication | Registration, email/phone login, OTP, password reset, refresh rotation/reuse detection, CSRF header, sessions, account deletion, Google-disabled state |
| Booking | 320-seat map, cross-level pricing, holds, expiry, best seats, concurrent double-booking protection, maximum seats, pay-at-cinema flow |
| Payments and tickets | Server-side payment verification, failure behavior, wallet, discounts and promos, one QR ticket per seat, PDF generation |
| Staff operations | Backend RBAC, box-office sales, cancellation/refund rules, showtime cancellation, QR scanning, concurrent scans, offline sync |
| Platform | Immutable audit log, settings validation, encrypted secret preservation, maintenance, templates, reports, encrypted backup and restore |
| Client | Arabic/English dictionary parity, placeholder parity, money/date formatting, localized-field fallback |

## Latest verified results

Recorded on 2026-11-30 with Node.js 24, PostgreSQL 16, Prisma 6.12, Jest 30.5, and Vitest 3.2.

### API

```text
Unit: 6 suites, 41 tests passed
E2E:  5 suites, 55 tests passed
Total: 11 suites, 96 tests passed, 0 failed
```

| Suite | Tests |
|---|---:|
| `common/utils/utils.spec.ts` | 9 |
| `auth/guards.spec.ts` | 6 |
| `backups/backup-crypto.spec.ts` | 2 |
| `bookings/best-seats.spec.ts` | 8 |
| `halls/layout.spec.ts` | 6 |
| `showtimes/pricing.spec.ts` | 10 |
| `test/auth.e2e-spec.ts` | 12 |
| `test/booking.e2e-spec.ts` | 17 |
| `test/platform.e2e-spec.ts` | 8 |
| `test/settings-communications.e2e-spec.ts` | 5 |
| `test/staff-operations.e2e-spec.ts` | 13 |

### Client

```text
Test Files: 2 passed
Tests:      12 passed
```

### Static and supply-chain checks

| Check | Result |
|---|---|
| API Prisma validation, TypeScript, ESLint, build | Passed |
| Client TypeScript, ESLint, build | Passed |
| API `npm audit --omit=dev` | 0 vulnerabilities |
| Client `npm audit --omit=dev` | 0 vulnerabilities |
| Clean `npm ci` from both lock files | Passed |

## Continuous integration

`.github/workflows/ci.yml` contains three independent jobs:

1. API typecheck, lint, unit tests, build, and production dependency audit.
2. Client typecheck, lint, tests, build, and production dependency audit.
3. Full API E2E tests against PostgreSQL 16, including encrypted backup/restore using PostgreSQL client tools.
