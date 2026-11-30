# Cinema Booking Platform

[![CI](https://github.com/Mohammad-Kashmar135/cinema-booking-platform/actions/workflows/ci.yml/badge.svg)](https://github.com/Mohammad-Kashmar135/cinema-booking-platform/actions/workflows/ci.yml)

A production-oriented, full-stack cinema booking platform for a single cinema (one 320-seat hall at launch, multi-hall ready), priced in Syrian Pounds (SYP). Customers browse and book seats online; box-office staff sell walk-in tickets and process cancellations; scanner staff validate QR tickets at the door (including offline); administrators manage the catalogue, pricing, people and platform.

- **Backend:** NestJS 11 · TypeScript · PostgreSQL · Prisma 6 · REST + Swagger/OpenAPI · JWT + hashed refresh sessions · RBAC guards
- **Frontend:** React 19 · Vite 7 · TypeScript · Arabic (default, RTL) and English (LTR)
- **Runs natively** with Node.js and PostgreSQL. There is no Docker or container configuration.

> 📘 **دليل الإعداد والتشغيل بالعربية:** [`docs/SETUP_AR.md`](docs/SETUP_AR.md)

---

## Contents

1. [Features](#features)
2. [Repository layout](#repository-layout)
3. [Quick start (native)](#quick-start-native)
4. [Demo accounts](#demo-accounts)
5. [Scripts](#scripts)
6. [Testing](#testing)
7. [Documentation](#documentation)
8. [External integrations that need live credentials](#external-integrations-that-need-live-credentials)
9. [Deliberately out of scope for V1](#deliberately-out-of-scope-for-v1)

---

## Features

| Area | What is implemented |
|---|---|
| **Seat map** | Level picker (Ground Floor / Balcony) → rows/sections → seats. States: Available, Selected, Held, Sold, Blocked. Cross-level selection, "best available" auto-pick, configurable max seats per booking, zoom, fit-to-width. |
| **Concurrency** | Hold timer starts only when the customer proceeds to payment. A partial unique index makes a seat physically impossible to hold/sell twice per showtime; expired holds are released automatically every 30 s. |
| **Hall** | 320 seats: Ground Floor A1–A90, B1–B90, C1–C90 (270 seats, drawn as 10 groups of 9 with an aisle after each group); Balcony D1-01–D1-17, D2-01–D2-17, D3-01–D3-16 (no internal aisles). Admin seat blocking per showtime or across all showtimes. |
| **Auth** | Email or phone + password, email & SMS OTP verification, passwordless OTP login, Google sign-in with verified-email account linking, forgot password, JWT access tokens + rotating hashed refresh sessions (httpOnly cookie) with reuse detection, sign-out-everywhere. |
| **OTP security** | Single-use, expiring, HMAC-hashed codes; attempt limits; resend cooldown; per-route rate limiting; dev-only mock delivery when no provider is configured. |
| **Accounts** | Profile (name, email, phone, avatar), password change, session list, OTP-confirmed account deletion with anonymisation that keeps legally required booking/payment records. |
| **Movies & media** | Full movie metadata, statuses (Coming Soon / Available for Booking / Finished), publication, booking windows, multiple images & trailers via upload or external URL through a storage abstraction (files never stored in PostgreSQL). |
| **Showtimes** | Multiple per day, end time = start + duration, cleaning buffer, booking cutoff, languages. Overlaps are rejected by the application **and** by a PostgreSQL exclusion constraint. Format-extensible (2D seeded; 3D/IMAX/VIP addable). |
| **Pricing** | Hierarchical price rules (showtime › movie › format, each narrowed by section › level), higher balcony pricing, configurable service fee and tax (fixed or %), immutable per-booking price snapshots. |
| **Discounts** | Movie-specific automatic discounts and promo codes (%, fixed, dates, total & per-user limits, minimum value, movie scope, toggle). Discounts never stack — the single best one is applied. |
| **Payments** | Provider-independent gateway interface; mock provider (dev/test); Sham Cash adapter ready for credentials; wallet; cash & Sham Cash at the box office. Tickets are issued **only after server-side verification**. |
| **Wallet** | Never expires, must cover 100% of a booking (no partial/mixed payments), full ledger (credits, debits, refunds, adjustments). |
| **Refunds & cancellations** | No online customer cancellation; box-office cancellation with source, reason, time and employee recorded. Cinema-initiated showtime cancellation with full refund or wallet credit. Cumulative refunds can never exceed the payment (enforced in code and by a CHECK constraint). |
| **Tickets & scanner** | One ticket + QR per seat with a 256-bit random token (no personal data in the QR). View, PDF download, print, email attachment. Browser-camera scanner that scans continuously, prevents duplicates atomically, logs employee/device/result, and works **offline** with a hashed ticket manifest, a sync queue and conflict detection. |
| **RBAC** | Three roles: Super Admin (everything), Staff Scanner (scans tickets, box-office sales, cash confirmation, booking view) and Customer. Enforced by NestJS guards on every route. |
| **Admin dashboard** | Movies, genres, halls & seats, showtimes, pricing, discounts, promo codes, banners, bookings (search, resend tickets, audited corrections), customers (disable/enable/ban), staff & permissions, payments/refunds, wallets, notifications, support, reports, settings, backups, maintenance, audit log. |
| **Audit log** | Actor, action, entity, old/new values, reason, time, IP and device. Append-only: database triggers block UPDATE/DELETE/TRUNCATE for every role. |
| **Notifications** | Email + in-app. Booking/payment confirmation, ticket issued, showtime reminder (default 24 h, configurable), discount alert, new movie, showtime changed, seat available. Arabic/English templates with variables, preview, test send, restore defaults, delivery log. SMTP credentials live only in environment variables. |
| **Support** | Private support tickets (Booking/Payment/General/Other; New/In Progress/Resolved) and a configurable WhatsApp button. |
| **Reports** | Sales overview, revenue, tickets, occupancy, best-selling movies, revenue by movie/showtime, successful vs failed payments, Ground Floor vs Balcony — date-range filters with Excel and PDF export. |
| **Backups & maintenance** | Manual AES-256-GCM-encrypted `pg_dump` backups with retention, failure notifications, audited permission-controlled restore with an automatic pre-restore safety backup and post-restore verification. Scheduled maintenance windows with automatic start/end and early termination; admin area stays available. |
| **Localisation** | Every customer, staff and admin screen in Arabic (RTL, default) and English (LTR), header language switch, preference persisted locally and on the account. |

---

## Repository layout

```
cinema-booking-platform/
├── api/                    NestJS REST API
│   ├── prisma/             schema.prisma, migrations (incl. SQL constraints & triggers), seed.ts
│   ├── src/
│   │   ├── common/         guards, decorators, filters, logging, RBAC constants, utilities
│   │   ├── config/         typed environment configuration
│   │   ├── infrastructure/ storage (local driver) and messaging (SMTP / SMS / mock outbox)
│   │   ├── modules/        the 24 feature modules (see below)
│   │   └── prisma/         PrismaService
│   ├── test/               E2E suites (supertest against a real PostgreSQL test DB)
│   └── scripts/            export-openapi.ts
├── client/                 React + Vite single-page app
│   └── src/
│       ├── app/            auth, settings and toast providers
│       ├── components/     layout, seat map, generic CRUD page, UI kit
│       ├── i18n/           ar.ts (default) and en.ts dictionaries
│       ├── lib/            API client, formatting, shared types
│       └── pages/          customer, staff and admin screens
├── docs/                   architecture, Arabic setup guide, API reference, deployment, testing, integrations, openapi.json
├── .env.example            every configuration variable with safe placeholders
├── .gitignore
└── README.md
```

**API modules (24):** `auth`, `users`, `roles`, `permissions`, `admin`, `movies`, `genres`, `halls`, `showtimes`, `bookings`, `payments`, `tickets`, `scanner`, `wallet`, `discounts`, `promo-codes`, `homepage`, `notifications`, `support`, `reports`, `audit-log`, `settings`, `backups`, `maintenance`.

---

## Quick start (native)

### Prerequisites

| Tool | Version | Notes |
|---|---|---|
| Node.js | **20.12+** (22 LTS recommended) | npm ships with Node |
| PostgreSQL | **14+** (developed on 16) | The standard install includes the `btree_gist` extension used by a migration |
| `pg_dump` / `pg_restore` | same major as the server | Only needed for the backup/restore feature; must be on `PATH` or set via `PG_DUMP_PATH` / `PG_RESTORE_PATH` |

### 1 — Create the database

```bash
# as a PostgreSQL superuser (e.g. `sudo -u postgres psql` on Linux, or psql from the Windows installer)
CREATE ROLE cinema WITH LOGIN PASSWORD 'choose-a-strong-password';
CREATE DATABASE cinema_booking OWNER cinema;
-- optional, only for running the E2E tests:
CREATE DATABASE cinema_booking_test OWNER cinema;
```

The migrations run `CREATE EXTENSION IF NOT EXISTS btree_gist`. If your role cannot create extensions, run that statement once as a superuser in `cinema_booking`.

### 2 — Configure

```bash
cp .env.example api/.env            # then edit api/.env
cp client/.env.example client/.env  # optional; defaults work for local development
```

Set at least `DATABASE_URL`, `JWT_ACCESS_SECRET`, `OTP_SECRET`, `BACKUP_ENCRYPTION_KEY` and `SEED_SUPERADMIN_PASSWORD`. Generate secrets with:

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
```

### 3 — Install, migrate, seed

```bash
cd api
npm install
npm run prisma:generate     # generate the Prisma client explicitly
npm run prisma:validate
npm run db:migrate          # prisma migrate deploy
npm run db:seed             # roles, permissions, Super Admin, 320-seat hall, 2D format, settings, templates (+ sample data)

cd ../client
npm install
```

The seed is idempotent and safe to re-run. Set `SEED_SAMPLE_DATA=false` to skip the sample catalogue and demo accounts (always do this in production).

### 4 — Run

```bash
# terminal 1
cd api && npm run start:dev          # http://localhost:3000  ·  Swagger UI: http://localhost:3000/api/docs

# terminal 2
cd client && npm run dev             # http://localhost:5173  (proxies /api and /uploads to the API)
```

### 5 — Production build

```bash
cd api && npm run build && npm run start:prod
cd client && npm run build           # static files in client/dist — serve them behind the same origin as /api
```

See [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) for a reverse-proxy configuration, process supervision on Linux and Windows, and the production checklist.

---

## Demo accounts

Created only when `SEED_SAMPLE_DATA=true` (development):

| Role | Login | Password |
|---|---|---|
| Super Admin | value of `SEED_SUPERADMIN_EMAIL` (default `superadmin@salamiyah.local`) | value of `SEED_SUPERADMIN_PASSWORD` |
| Staff (Scanner & Box Office) | `clerk@salamiyah.local` | `Staff12345` |
| Customer | `customer@salamiyah.local` | `Customer123` |

In development, with no SMTP/SMS provider configured, messages go to a mock outbox in the API log, and with `OTP_DEV_ECHO=true` the OTP code is also returned in the API response (`devCode`) so you can complete verification flows. The echo is always disabled when `NODE_ENV=production`.

---

## Scripts

| `api/` | Purpose |
|---|---|
| `npm run start:dev` / `build` / `start:prod` | Develop with watch mode / compile / run compiled output |
| `npm run typecheck` · `npm run lint` | TypeScript and ESLint checks |
| `npm run prisma:validate` · `prisma:generate` | Validate the schema / regenerate the client |
| `npm run db:migrate` · `db:seed` · `db:setup` | Apply migrations / seed / both |
| `npm test` · `test:unit` · `test:e2e` · `test:cov` | All tests / unit only / E2E only (needs the test DB) / coverage |
| `npm run openapi:export` | Regenerate `docs/openapi.json` without starting the server |

| `client/` | Purpose |
|---|---|
| `npm run dev` · `build` · `preview` | Dev server / production build / preview the build |
| `npm run typecheck` · `lint` · `test` | TypeScript, ESLint, Vitest |

---

## Testing

| Suite | Scope | Result |
|---|---|---|
| API unit (Jest) | pricing & non-stacking discounts, best-available seats, hall layout (320 seats), RBAC guards, mock gateway signatures, backup encryption, utilities | ✅ passing |
| API E2E (Jest + supertest, real PostgreSQL) | registration & OTP, login/refresh/logout, seat hold & concurrent double-booking, hold expiry, payment & ticket issuance, wallet, QR scanning & offline sync conflicts, RBAC, box-office sales & cancellation rules, refunds, showtime cancellation, audit immutability, backups/restore, maintenance | ✅ passing |
| Client unit (Vitest) | AR/EN dictionary parity and placeholders, money/date formatting | ✅ passing |

**Latest run: API 11 suites / 96 tests passed · Client 2 files / 12 tests passed · both builds and lints clean.** Full details in [`docs/TESTING.md`](docs/TESTING.md).

E2E tests refuse to run against a database whose name does not contain `test`. Point them at your test DB with `TEST_DATABASE_URL`.

---

## Documentation

| Document | Contents |
|---|---|
| [`docs/SETUP_AR.md`](docs/SETUP_AR.md) | دليل الإعداد والتشغيل الكامل باللغة العربية (Windows / Linux / macOS) |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Architecture, data model, booking/payment/scanner flows, concurrency, security, i18n |
| [`docs/API.md`](docs/API.md) | Conventions, authentication, error codes and the full endpoint reference |
| [`docs/openapi.json`](docs/openapi.json) | OpenAPI 3 document (interactive version at `/api/docs` when `SWAGGER_ENABLED=true`) |
| [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) | Native production deployment, reverse proxy, services, hardening checklist |
| [`docs/TESTING.md`](docs/TESTING.md) | Test inventory, how to run, recorded results |
| [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md) | What each external provider needs to go live |

---

## External integrations that need live credentials

Everything works end-to-end in development without any external account. Before going live you need:

| Integration | Status in this codebase | What you must provide |
|---|---|---|
| **Sham Cash (online payments)** | Gateway adapter, webhook endpoint with HMAC signature verification, and refund path are implemented behind the provider-independent interface; the online method is shown as unavailable until configured. Box-office Sham Cash recording works today. | Merchant ID, API key, webhook secret, base URL and the official API documentation to finalise request/response field mapping (`SHAM_CASH_*`). |
| **SMTP (email)** | Nodemailer transport; templates, PDF ticket attachments, delivery log. | SMTP host, port, user, password and a verified sender (`SMTP_*`, `MAIL_FROM`). |
| **SMS gateway (OTP)** | Provider interface with a generic HTTP JSON driver and a dev mock. | Gateway URL, token and sender ID (`SMS_PROVIDER=http`, `SMS_HTTP_*`), plus any provider-specific payload tweaks. |
| **Google sign-in** | ID-token verification and verified-email account linking. | An OAuth 2.0 Web client ID from Google Cloud Console with your production origin (`GOOGLE_CLIENT_ID`). |

Details: [`docs/INTEGRATIONS.md`](docs/INTEGRATIONS.md).

---

## Deliberately out of scope for V1

Per the specification, these are **not** implemented: Docker/containerisation; loyalty points, gift cards, standalone promotional offers, Apple/Google Wallet passes; multiple branches or currencies; accessible special seats and waitlists; live chat, customer analytics, FAQ/privacy/terms CMS pages; age verification and temporary account deactivation; SMS notifications beyond OTP and customer notification-preference centres; automated daily backups, system-status dashboard, SMTP configuration UI, manual IP blocking, version-management dashboard and unattended production deployment.
