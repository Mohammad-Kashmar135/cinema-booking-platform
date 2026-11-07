# Testing

## How to run

```bash
# API — unit tests only (no database needed)
cd api && npm run test:unit

# API — E2E tests (real PostgreSQL; the database name must contain "test")
export TEST_DATABASE_URL="postgresql://cinema:<password>@localhost:5432/cinema_booking_test?schema=public"
cd api && npm run test:e2e

# API — everything, serially
cd api && npm run test:all          # or: npm run test:cov for a coverage report

# Client
cd client && npm test
```

The E2E global setup applies all migrations to the test database, truncates every table (temporarily disabling only the audit-log TRUNCATE trigger for this reset), and runs the core seed (roles, permissions, Super Admin, the 290-seat hall, the 2D format, settings) without sample data. Each suite boots the real `AppModule` with the production HTTP pipeline (`configureApp`: helmet, validation, exception filter, cookies) and talks to it through `supertest`. External providers use their development fallbacks (mock gateway, mock mail/SMS outbox, `devCode` OTP echo), and backup files go to a temporary directory.

During E2E runs you will see `prisma:error` lines such as *"conflicting key value violates exclusion constraint"* or *"Unique constraint failed on (showtimeId, seatId)"*. These are **expected**: those tests deliberately attempt overlapping showtimes and concurrent double-bookings and assert that PostgreSQL rejects them.

## Coverage of the mandatory verification checklist

| Required area | Where it is proven |
|---|---|
| User registration & OTP | `auth.e2e-spec.ts` — registration, hashed single-use OTP, attempt limits, cooldown, passwordless login, reset |
| Login | `auth.e2e-spec.ts` — email/phone login, refresh rotation and reuse detection, CSRF header, logout-all |
| Seat selection & hold locking | `booking.e2e-spec.ts` — 290-seat map, cross-level holds with price snapshots, **concurrent double-booking**, hold expiry, max seats, best available |
| Payment & ticket issuance | `booking.e2e-spec.ts` — declined payment issues no tickets, one unpredictable QR per seat, wallet 100% rule, non-stacking discounts |
| QR scanning | `staff-operations.e2e-spec.ts` — single admission, duplicates, concurrent scans, offline sync conflicts, admission window, cancelled tickets |
| RBAC permissions | `staff-operations.e2e-spec.ts` + `guards.spec.ts` — customers, scanners, clerks, admins with granular permissions, Super-Admin-only routes, immediate revocation |
| Box-office cancellation rules | `staff-operations.e2e-spec.ts` — no online customer cancellation, audited staff cancellation, capped refunds, showtime cancellation compensation |

## Recorded results

Environment: Ubuntu 24.04, Node.js 22.23, PostgreSQL 16.15, Jest 30.5, Vitest 3.2 — recorded 2026-11-06.

### API (Jest) — 11/11 suites, 85/85 tests passed, 0 failed

```
Test Suites: 11 passed, 11 total
Tests:       85 passed, 85 total
Snapshots:   0 total
Ran all test suites in 2 projects.
```

**`api/src/common/utils/utils.spec.ts`** — 9 tests, 0.2 s

- ✅ normalises Syrian phone numbers including Arabic-Indic digits
- ✅ produces CSPRNG tokens, OTPs and human codes with the expected shape
- ✅ round-trips the versioned payload and rejects garbage
- ✅ substitutes variables and HTML-escapes them for email
- ✅ formats SYP amounts in both languages
- ✅ computes cinema-local day boundaries (Asia/Damascus, UTC+3)
- ✅ accepts defaults and rejects invalid values
- ✅ detects real file types from magic bytes
- ✅ rejects spoofed MIME headers, disallowed kinds and oversize files

**`api/src/modules/auth/guards.spec.ts`** — 6 tests, 0.2 s

- ✅ allows routes without authorization metadata
- ✅ requires every listed permission
- ✅ gives the Super Admin implicit access to everything, including Super-Admin-only routes
- ✅ rejects admins on Super-Admin-only routes even with all permissions
- ✅ checks staff-only and role requirements
- ✅ rejects unauthenticated requests on protected routes

**`api/src/modules/backups/backup-crypto.spec.ts`** — 2 tests, 0.3 s

- ✅ round-trips data through AES-256-GCM
- ✅ detects tampering and wrong keys

**`api/src/modules/bookings/best-seats.spec.ts`** — 5 tests, 1.3 s

- ✅ chooses a contiguous block in the middle of the middle row
- ✅ moves sideways when the centre is taken
- ✅ respects a preferred level (balcony centre section first)
- ✅ falls back to the best individual seats when no contiguous block exists
- ✅ returns nothing when there are not enough seats

**`api/src/modules/halls/layout.spec.ts`** — 3 tests, 0.0 s

- ✅ has exactly 290 seats: 240 on the Ground Floor and 50 on the Balcony
- ✅ labels rows A1–C80 and balcony sections D1-01–D3-16
- ✅ formats labels by style

**`api/src/modules/payments/gateway/mock.gateway.spec.ts`** — 2 tests, 0.1 s

- ✅ verifies a signed approval for the exact amount
- ✅ treats declined, unsigned, tampered or pending results as not paid

**`api/src/modules/showtimes/pricing.spec.ts`** — 10 tests, 0.0 s

- ✅ falls back to the format base price
- ✅ applies a higher balcony (level) price over the format default
- ✅ prefers showtime > movie > format, and section > level within a scope
- ✅ ignores rules that target another movie, showtime or format
- ✅ computes percentage and fixed amounts capped at the subtotal
- ✅ picks only the single best eligible candidate
- ✅ prefers the automatic discount on ties and returns null when nothing applies
- ✅ supports fixed and percentage fees, disabled fees and rounding to whole SYP
- ✅ computes the total as (subtotal − discount) + service fee + tax on both
- ✅ charges no fees on a fully discounted booking

**`api/test/auth.e2e-spec.ts`** — 12 tests, 5.7 s

- ✅ registers with email, sends a hashed single-use OTP and verifies the email
- ✅ enforces unique email and phone
- ✅ validates DTOs strictly (rejects weak passwords and unknown fields)
- ✅ logs in with email or phone + password and rejects bad credentials
- ✅ supports passwordless OTP login with attempt limits and resend cooldown
- ✅ does not reveal whether an account exists when requesting codes
- ✅ resets a forgotten password and revokes all sessions
- ✅ rotates refresh tokens and revokes the session on refresh-token reuse
- ✅ cookie-based refresh requires the anti-CSRF header
- ✅ logs out of all sessions
- ✅ deletes an account after OTP and anonymises personal data
- ✅ reports Google sign-in as not configured when no client id is set

**`api/test/booking.e2e-spec.ts`** — 14 tests, 11.3 s

- ✅ exposes the 290-seat map split into Ground Floor and Balcony with balcony pricing
- ✅ prevents overlapping showtimes in the same hall (including the cleaning buffer)
- ✅ requires authentication and a verified contact before booking
- ✅ holds seats across both levels with an immutable price snapshot and hold timer
- ✅ never double-books a seat under concurrent requests
- ✅ releases expired holds automatically
- ✅ enforces the maximum seats per booking
- ✅ suggests best available seats as a contiguous central block
- ✅ only issues tickets after backend payment verification (declined → no tickets)
- ✅ issues one ticket with an independent unpredictable QR token per seat
- ✅ pays with the wallet only when it covers 100% of the total
- ✅ applies only the single best discount (no stacking) and enforces promo limits
- ✅ blocks seats per showtime and rejects them in bookings
- ✅ creates in-app notifications after confirmation

**`api/test/platform.e2e-spec.ts`** — 8 tests, 2.5 s

- ✅ records audit entries with actor, old/new values, reason and IP
- ✅ makes audit logs immutable at the database level
- ✅ validates settings strictly
- ✅ applies the service fee as a percentage when configured
- ✅ blocks customers during maintenance while staff keep access, then ends early
- ✅ lets Super Admin edit, preview, test and restore notification templates
- ✅ serves reports with date filtering and Excel/PDF exports
- ✅ creates encrypted manual backups and restores them with a safety backup and verification

**`api/test/staff-operations.e2e-spec.ts`** — 14 tests, 14.5 s

- ✅ RBAC enforced on the backend › denies customers access to admin, staff and report endpoints
- ✅ RBAC enforced on the backend › limits scanners to scanning and clerks to box-office operations
- ✅ RBAC enforced on the backend › lets one staff member hold both Scanner and Clerk capabilities
- ✅ RBAC enforced on the backend › grants Admins only their individually assigned permissions and reserves settings for Super Admin
- ✅ RBAC enforced on the backend › applies permission revocation immediately (no stale token privileges)
- ✅ Box office walk-in bookings › sells to a walk-in customer, records cash and the employee, and issues tickets
- ✅ Box office walk-in bookings › requires a customer name and phone
- ✅ Cancellation rules › customers cannot cancel online; staff cancel with audit data and capped refunds
- ✅ QR ticket scanning › admits a ticket once, rejects duplicates and unknown codes, and logs every scan
- ✅ QR ticket scanning › admits concurrently scanned tickets exactly once
- ✅ QR ticket scanning › syncs the offline queue idempotently and flags cross-device reuse conflicts
- ✅ QR ticket scanning › rejects tickets outside the admission window
- ✅ QR ticket scanning › rejects scans of cancelled tickets
- ✅ Cinema-initiated showtime cancellation › cancels every booking with wallet credit for customers and refunds for walk-ins

### Client (Vitest) — 2 files, 12 tests passed

```
 ✓ src/lib/format.test.ts (8 tests)
 ✓ src/i18n/i18n.test.ts (4 tests)

 Test Files  2 passed (2)
      Tests  12 passed (12)
```

- **i18n:** Arabic and English have identical key sets, identical `{{placeholders}}` per key, no empty strings, and every seat-map availability error code is translated.
- **Formatting:** SYP amounts in both languages, null/fraction handling, localised field fallback, Arabic movie titles, cinema-timezone day boundaries.

### Static checks and builds

| Check | Result |
|---|---|
| `api`: `prisma validate` | ✅ schema valid |
| `api`: `tsc --noEmit` (src, tests, seed, scripts) | ✅ 0 errors |
| `api`: `eslint` | ✅ 0 problems |
| `api`: `nest build` | ✅ |
| `client`: `tsc -b` | ✅ 0 errors |
| `client`: `eslint` | ✅ 0 problems |
| `client`: `vite build` | ✅ 0 warnings; staff/admin areas split into lazy chunks |

### Manual end-to-end walkthrough

The running stack was exercised in Chromium (Playwright) in Arabic and English on desktop (1440×900) and iPhone 13 viewports: home, catalogue, movie details, level picker and seat map, checkout with live hold timer, mock gateway approval, confirmation with per-seat QR tickets, account tickets, admin dashboard, reports, halls & seat blocking, showtimes, settings, staff, audit, backups, notifications, bookings, staff hub, box office and scanner (online indicator and cached offline manifest). Issues found during this pass and fixed: the seat-map grid expanding past the viewport in RTL, the mobile header overflowing narrow phones, `/auth/refresh` sharing the strict login rate limit (customers behind a shared NAT address could be logged out), and anonymous visitors triggering a needless refresh request on every page load.

### Clean-room verification of the delivered archive

The final `cinema-booking-platform.zip` was extracted into an empty directory and set up exactly as the README and the Arabic guide describe, using a **new, non-superuser PostgreSQL role** that owns fresh databases (the extension created once by the `postgres` superuser):

`npm ci` → `prisma validate` → `db:migrate` → `db:seed` → `typecheck` → `lint` → `build` → all API unit + E2E tests → client `npm ci` → `typecheck` → `lint` → `vitest` → `vite build`.

This run caught one defect that a superuser development database had hidden: **restoring a backup failed for a regular schema-owner role**, because `pg_restore --clean` tried to drop the `btree_gist` extension, which only its owner may do. Restores now use a table-of-contents list that skips extension entries; the fix passes under both a superuser and a regular owner role.
