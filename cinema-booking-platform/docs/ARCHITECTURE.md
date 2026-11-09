# Architecture & Technical Design

This document describes how the Cinema Booking Platform is built and why. It is written for engineers who will operate, extend or audit the system.

- [1. System overview](#1-system-overview)
- [2. Technology choices](#2-technology-choices)
- [3. Backend structure](#3-backend-structure)
- [4. Request pipeline](#4-request-pipeline)
- [5. Data model](#5-data-model)
- [6. Database-level guarantees](#6-database-level-guarantees)
- [7. Booking lifecycle](#7-booking-lifecycle)
- [8. Pricing, discounts, fees](#8-pricing-discounts-fees)
- [9. Payments, wallet and refunds](#9-payments-wallet-and-refunds)
- [10. Tickets and the scanner](#10-tickets-and-the-scanner)
- [11. Authentication and sessions](#11-authentication-and-sessions)
- [12. Authorisation (RBAC)](#12-authorisation-rbac)
- [13. Audit log](#13-audit-log)
- [14. Notifications](#14-notifications)
  - [14a. OTP delivery, encrypted settings secrets](#14a-otp-delivery-encrypted-settings-secrets)
- [15. Backups and maintenance](#15-backups-and-maintenance)
- [16. Background jobs](#16-background-jobs)
- [17. Security controls](#17-security-controls)
- [18. Frontend](#18-frontend)
- [19. Extending the system](#19-extending-the-system)

---

## 1. System overview

```
                 ┌─────────────────────────── Browser ───────────────────────────┐
                 │ React SPA (customer · staff · admin) — Arabic RTL / English LTR │
                 └──────────────┬──────────────────────────────┬─────────────────┘
                     /api/* JSON │ Bearer access token          │ /uploads/* media
                                 ▼                              ▼
┌───────────────────────────────────────── NestJS API (Node.js) ─────────────────────────────────────────┐
│ helmet · CORS allow-list · hpp · cookie-parser · JSON body limit · request-id middleware                │
│ Global guards: Throttler → JWT auth → Permissions (RBAC) → Maintenance                                    │
│ ValidationPipe (whitelist + forbidNonWhitelisted) · AllExceptionsFilter (stable error codes)            │
│ 24 feature modules ── Prisma ──► PostgreSQL (constraints, exclusion constraint, triggers)              │
│ Infrastructure: StorageService (local driver) · Mail (SMTP / mock) · SMS (HTTP / mock) · PaymentGateways │
│ Interval jobs: hold expiry · reminders · showtime completion · maintenance transitions                  │
└───────────────────────────────────────────────────────────────────────────────────────────────────────┘
                 │ pg_dump / pg_restore (backups)        │ SMTP · SMS gateway · Sham Cash · Google
```

The SPA and API are deployed on the **same origin** (`/` → static client, `/api` → API, `/uploads` → media). That keeps the refresh-token cookie `SameSite=Strict` and avoids CORS in production.

## 2. Technology choices

| Concern | Choice | Reason |
|---|---|---|
| Runtime | Node.js 20.12+ (22 LTS) | `process.loadEnvFile`, native `fetch`, stable `crypto` APIs |
| Framework | NestJS 11 (Express 5) | Modules, DI, guards and pipes map directly onto the RBAC/validation requirements |
| ORM | Prisma 6.19 (`prisma-client-js`) | Typed client, versioned SQL migrations; the classic generator needs no driver adapters |
| Database | PostgreSQL 14+ | Partial unique indexes, exclusion constraints (`btree_gist`), CHECK constraints, triggers, row locks |
| Validation | class-validator / class-transformer | DTO whitelisting and type coercion at the edge |
| Docs | @nestjs/swagger (OpenAPI 3) | Generated from decorators; exported to `docs/openapi.json` |
| Frontend | React 19, Vite 7, TanStack Query 5, React Router 7, i18next | Fast builds, cached server state, mature i18n with RTL |
| QR | `qrcode` (generation), `jsqr` + `getUserMedia` (scanning) | No native app needed; works on any phone browser |
| Documents | `pdfkit` (tickets, report PDFs), `exceljs` (report XLSX) | Pure JS, no headless browser |

## 3. Backend structure

```
api/src/
├── main.ts / bootstrap.ts      app factory, security middleware, Swagger, static uploads
├── load-env.ts                 loads api/.env with Node's built-in loader (real env vars win)
├── config/configuration.ts     typed config (APP_CONFIG token); fails fast on missing secrets
├── prisma/                     PrismaService (connection lifecycle)
├── common/
│   ├── constants/rbac.ts       roles, permission catalogue, staff-role defaults
│   ├── decorators/             @Public, @RequirePermissions, @SuperAdminOnly, @StaffOnly, @CurrentUser …
│   ├── filters/                AllExceptionsFilter → { statusCode, code, message, details, requestId }
│   ├── context/                AsyncLocalStorage request context (requestId, userId, ip, user agent)
│   ├── logging/json-logger.ts  structured JSON logs
│   └── utils/                  crypto helpers, phone/email normalisation, formatting
├── infrastructure/
│   ├── storage/                StorageService + magic-byte file validation
│   └── messaging/              MailService (SMTP or mock outbox), SmsService (HTTP or mock)
└── modules/                    one folder per feature module
```

Each module owns its controller(s), service(s) and DTOs. Cross-module calls go through exported services (e.g. `BookingsService` uses `PaymentsService`, `WalletService`, `TicketsService`, `NotificationsService`, `AuditService`). Pure business logic is kept in I/O-free files so it can be unit tested exhaustively: `showtimes/pricing.ts`, `bookings/best-seats.ts`, `halls/layout.ts`, `backups/backup-crypto.ts`.

| Module | Responsibility |
|---|---|
| `auth` | Registration, login (email/phone), OTP request/verify/login, password reset, Google sign-in, token issuing and rotation, sessions |
| `users` | Own profile, avatar, contact changes with re-verification, password change, account deletion & anonymisation |
| `roles`, `permissions` | Role catalogue and the permission catalogue |
| `admin` | Customer moderation (disable/enable/ban with reason), staff accounts, role/permission assignment, manual password set, dashboard stats |
| `movies`, `genres` | Catalogue, media upload/URL, publication, booking windows |
| `halls` | Hall/level/section/seat layout and seat blocks |
| `showtimes` | Scheduling with overlap protection, formats, price rules, seat map, cancellation entry point |
| `bookings` | Quote, hold, checkout, confirmation, box office, cancellation, corrections, seat moves, hold expiry |
| `payments` | Gateway abstraction (mock, Sham Cash), verification, webhooks, refunds |
| `tickets` | Ticket issuance, PDFs, resend |
| `scanner` | Online scan, offline manifest, offline sync with conflict detection, scan log |
| `wallet` | Balances and ledger, admin adjustments |
| `discounts`, `promo-codes` | Automatic discounts, promo codes and redemptions |
| `homepage` | Hero, now showing, coming soon, most watched, banners |
| `notifications` | In-app inbox, email delivery, templates, delivery log, reminders |
| `support` | Private tickets and messages, WhatsApp contact |
| `reports` | Aggregations and XLSX/PDF export |
| `audit-log` | `AuditService.record()` and read-only listing |
| `settings` | Typed, validated platform settings (Super Admin) and the public subset |
| `backups` | Encrypted dump/restore with retention |
| `maintenance` | Windows, automatic transitions, global guard |

## 4. Request pipeline

1. **Middleware:** `helmet` (CSP in production), CORS allow-list from `CORS_ORIGINS`, `hpp` (HTTP parameter pollution), cookie parser, 1 MB JSON limit, request-id middleware (AsyncLocalStorage context; `X-Request-Id` echoed).
2. **Global guards, in order:**
   1. `ThrottlerGuard` — default limit per IP; stricter `@Throttle` on login/register/Google (`THROTTLE_AUTH_LIMIT`), OTP and reset endpoints (`THROTTLE_OTP_LIMIT`) and a separate limit for session refresh (`THROTTLE_REFRESH_LIMIT`).
   2. `JwtAuthGuard` — every route is protected unless marked `@Public()`. Verifies the JWT, then loads the user and **session** from the database on each request, so disabling/banning a user, revoking a session or changing permissions takes effect immediately (no stale token privileges).
   3. `PermissionsGuard` — evaluates `@RequirePermissions(...)`, `@SuperAdminOnly()`, `@StaffOnly()` and role requirements.
   4. `MaintenanceGuard` — during an active window only staff and routes marked `@MaintenanceExempt()` (authentication, public settings, maintenance status, health, scanner, backups) pass.
3. **ValidationPipe:** `whitelist`, `forbidNonWhitelisted`, `transform`. Unknown fields are rejected, not silently dropped.
4. **AllExceptionsFilter:** every error becomes `{ statusCode, code, message, details?, requestId, path, timestamp }`. Prisma errors are mapped (`P2002` → `UNIQUE_CONSTRAINT`, exclusion violation `23P01` → `SHOWTIME_OVERLAP`, CHECK → `CHECK_CONSTRAINT`, trigger → `IMMUTABLE_RECORD`). Stack traces never reach clients. The client localises `code`.

## 5. Data model

Key entities (see `api/prisma/schema.prisma` for every field, index and relation):

```
User ─┬─< UserRole >── Role ──< RolePermission >── Permission
      ├─< UserPermission >── Permission           (individual grants for Admins/Staff)
      ├─< Session (hashed refresh token)          ├─< OtpCode (HMAC-hashed)
      ├── Wallet ─< WalletTransaction             ├─< Notification
      └─< Booking ─┬─< BookingSeat >── Seat       └─< SupportTicket ─< SupportMessage
                   ├─< Payment ─< Refund
                   ├─< Ticket ─< ScanLog
                   └── PromoRedemption >── PromoCode

Hall ─< HallLevel ─< HallSection ─< Seat ─< SeatBlock (per showtime or global)
Movie ─< MovieMedia, ─< MovieGenre >── Genre, ─< Showtime >── Hall, ScreeningFormat
PriceRule (format | movie | showtime scope × level | section)    Discount (optional movie)
SeatAlert (customer asked to be told when seats free up)   NotificationTemplate · NotificationTypeConfig · NotificationDelivery
Setting (key → JSON)   AuditLog (append-only)   Backup · BackupRestore   MaintenanceWindow   Banner
```

Design notes:

- **Money** is stored as integer SYP (`Int`). All arithmetic is integer; percentages are floored to whole pounds.
- **Price snapshots:** every `BookingSeat` stores its own `price` and the booking stores `subtotal`, `discountAmount`, `serviceFee`, `tax`, `total` and a JSON `priceSnapshot` (rules, discount candidate chosen, fee settings at the time). Later price or settings changes never alter existing bookings.
- **Multi-hall ready:** halls, levels and sections are data, not code. The 320-seat layout (Ground Floor 3 × 90 in groups of 9, Balcony 50) is produced by `halls/layout.ts` and seeded; new halls can be added through the API.
- **Formats:** `ScreeningFormat` rows (2D seeded) carry a base price; 3D/IMAX/VIP are added as data.
- **Times** are stored in UTC; "cinema-local" days (reports, reminders, the scanner's "today") are computed in `CINEMA_TIMEZONE` (default `Asia/Damascus`).

## 6. Database-level guarantees

`prisma/migrations/*_constraints/migration.sql` adds what Prisma's schema language cannot express:

| Guarantee | Mechanism |
|---|---|
| No overlapping showtimes in a hall (including the cleaning buffer) | `EXCLUDE USING gist ("hallId" WITH =, tsrange("startsAt","blockedUntil") WITH &&) WHERE status <> 'CANCELLED'` |
| A seat is held/sold at most once per showtime | Partial unique index on `booking_seats("showtimeId","seatId") WHERE status IN ('HELD','SOLD')` |
| A seat is blocked at most once per showtime and once globally | Two partial unique indexes on `seat_blocks` |
| Wallet balance never negative | `CHECK (balance >= 0)` |
| Refunds never exceed the payment | `CHECK (refundedAmount BETWEEN 0 AND amount)` on `payments` |
| Promo usage never exceeds its limit | `CHECK (maxTotalUses IS NULL OR usedCount <= maxTotalUses)` |
| Non-negative amounts everywhere | CHECK constraints on bookings, seats, prices, refunds, discounts |
| Audit log is append-only | `BEFORE UPDATE OR DELETE` and `BEFORE TRUNCATE` triggers raise `insufficient_privilege` for every role |

The application checks the same rules first to return friendly errors; the database is the last line of defence against races and bugs.

## 7. Booking lifecycle

```
 select seats (client only — no server state)
        │  POST /bookings/quote          price preview, best single discount
        ▼
 proceed to payment ─── POST /bookings ───────────────► Booking PENDING_PAYMENT, seats HELD, holdExpiresAt = now + holdMinutes
        │                                                (the hold timer starts here, not on seat click)
        ├── DELETE /bookings/:id/hold ─────────────────► seats RELEASED (customer abandons)
        ├── hold expires (30 s job) ───────────────────► Booking EXPIRED, seats RELEASED, "seat available" notifications
        ▼
 POST /bookings/:id/checkout  { method: "SHAM_CASH" }   # the only self-service method — no customer-selectable "pay at the cinema"
        └── SHAM_CASH (online): Payment PENDING + provider intent → customer redirected to provider
                │
                ▼
 POST /bookings/:id/payments/:paymentId/verify   (and/or signed webhook)
        ├── provider says not paid ─► Payment FAILED, seats stay held until the timer ends
        └── provider confirms amount ─► single transaction:
               booking row locked → seats HELD→SOLD → Booking CONFIRMED → promo redemption → one Ticket per seat
               (if the hold had expired: re-acquire the same seats; if any was taken → automatic refund, HOLD_EXPIRED_REFUNDED)
        ▼
 post-commit: in-app + email notifications, PDF tickets attached
```

**Concurrency.** `POST /bookings` inserts `BookingSeat` rows with status `HELD` inside a transaction. If another request holds or sold any of the seats, the partial unique index rejects the insert and the API returns `SEAT_ALREADY_BOOKED` with the seat labels. Expired holds are released in the same transaction before inserting, so an abandoned hold never blocks a new customer. The E2E suite fires concurrent requests for the same seat and asserts exactly one succeeds.

**Box office.** `POST /box-office/bookings` (permission `box_office.sell`) is also the *only* place "pay at the cinema" exists — it is a staff action performed at the counter once the customer has actually arrived, never a self-service choice in the customer's own checkout. `paymentMethod: "CASH"` or `"SHAM_CASH"` sells seats directly as `SOLD`, records the payment with the employee, amount and timestamp, and issues tickets — atomically. `paymentMethod: "PAY_AT_CINEMA"` instead holds the seats (`booking.payAtVenue = true`, `holdExpiresAt` extended to `booking.inCinemaHoldMinutes`, 5 min by default) without recording a payment or issuing tickets, and the booking joins the same "awaiting payment" worklist as `GET /box-office/awaiting-payment`; staff confirm it minutes later with `POST /box-office/bookings/:id/confirm-cash` (row locked → payment recorded → seats SOLD → tickets). Customer name and phone are required, email optional, for every box-office sale or reservation. Staff can also print a thermal-receipt-ready ticket PDF (`GET /tickets/booking/:id/pdf`) straight from the sale confirmation once tickets exist.

**Cancellation.** Customers have no cancellation endpoint. `POST /bookings/:id/cancel` (permission `bookings.cancel`) records source, reason, time and employee, voids tickets, releases seats and refunds up to the remaining refundable amount to the original method, cash or wallet. Cinema-initiated **showtime cancellation** locks the showtime, cancels every booking and compensates with either a full refund to the original method or a wallet credit (walk-in customers without accounts are refunded).

**Corrections.** Admins can correct contact details or move a sold seat to another free seat; a reason is mandatory and the change is audited with old and new values. A moved seat gets a new ticket; the old one is voided.

## 8. Pricing, discounts, fees

`showtimes/pricing.ts` is pure and unit tested.

- **Seat price** = the most specific matching `PriceRule`. Scope order: showtime › movie › format; within a scope: section › level › whole scope. If nothing matches, the format's base price applies. The seed creates a higher **Balcony** level rule.
- **Discounts never stack.** Candidates are all active automatic discounts for the movie plus the entered promo code (if valid). The single candidate with the largest amount wins; on a tie the automatic discount wins. If the promo loses, the response says so (`checkout.betterDiscount` in the UI).
- **Promo codes:** percentage or fixed, start/end dates, max total uses, max uses per user, minimum booking value, all movies or a movie list, enable toggle. Usage is reserved with a row lock and confirmed only when the booking is paid; the CHECK constraint backs the limit.
- **Fees:** service fee and tax are each enabled/disabled and fixed or percentage (Super Admin). The service fee is computed on the discounted subtotal; tax is computed on the discounted subtotal **plus** the service fee. `total = (subtotal − discount) + serviceFee + tax`. A fully discounted booking has no fees.

## 9. Payments, wallet and refunds

```ts
interface PaymentGateway {
  readonly code: 'MOCK' | 'SHAM_CASH';
  readonly enabled: boolean;
  createIntent(input): Promise<PaymentIntent>;
  verify(providerRef, storedPayload): Promise<VerificationResult>; // authoritative, server-side
  refund(providerRef, amount, reason): Promise<RefundResult>;
}
```

- **Mock gateway** (development/testing, `PAYMENT_MOCK_ENABLED`): a hosted page in the SPA approves or declines; the API signs the outcome with `PAYMENT_MOCK_SECRET` (HMAC) and `verify()` checks signature **and** amount. Tampered, unsigned or mismatched results are treated as unpaid.
- **Sham Cash adapter:** implements the same interface with HTTP calls and a signature-verified webhook. Until real `SHAM_CASH_*` credentials are configured, it runs a built-in simulation by default (`SHAM_CASH_MOCK=true`): `createIntent` sends the customer straight to the existing `/checkout/return/:paymentId` page and `verify` reports it `SUCCEEDED` immediately, so checkout, box-office sales and tickets can be exercised end to end. Set `SHAM_CASH_MOCK=false` to disable the simulation and have online Sham Cash report as unavailable instead; see `docs/INTEGRATIONS.md`.
- **Secrets** stay on the server; the client only ever receives provider redirect data.
- **Tickets are issued only after `verify()` succeeds.** A webhook is treated as a hint and re-verified.
- **Wallet:** no expiry; must cover 100% of a booking; never mixed with another method; every movement locks the wallet row and appends a ledger entry with the resulting balance (credit, debit, refund, adjustment). Admin adjustments require a reason and are audited.
- **Refunds:** the payment row is locked, the remaining refundable amount computed, and `refundedAmount` incremented; cumulative refunds can never exceed the original amount (code + CHECK). Destinations: original method (provider refund), cash (box office) or wallet credit.

## 10. Tickets and the scanner

- One `Ticket` per booked seat. Its token is 32 bytes from a CSPRNG (base64url). The QR payload is `CBT1:<token>` — no names, phone numbers or booking amounts. The database also stores a SHA-256 hash of the token for the offline manifest.
- Customers see tickets in their account, download a PDF (one page per ticket with QR, movie, date/time, hall, level, row/section, seat and status), print, and receive the PDF by email.
- **Online scan** (`POST /scanner/scan`, permission `tickets.scan`): the `VALID → USED` transition is a single conditional `UPDATE … WHERE status = 'VALID'`, so two devices scanning simultaneously cannot both admit a ticket. Admission opens 180 minutes before the start and closes at the end of the showtime. Every scan writes a `ScanLog` (employee, device, ticket, booking, timestamp, result).
- **Scanner UI:** continuous camera scanning via `getUserMedia` + `jsQR` (no page reload between scans), manual entry fallback. Each result (valid or rejected) shows an enriched card — movie, showtime, hall/level/row/seat, customer name (or "Walk-in"), booking reference and payment method on a valid scan; a bilingual reason (already used / cancelled / outside the admission window / ticket not found) on a rejected one — with emoji markers (🎬📅🏛️🎫👤💳⏰❌) for fast recognition at a glance. Feedback is haptic (`navigator.vibrate([100])` on a valid scan, `navigator.vibrate([50, 50, 50])` on a rejected one) and audible (two short Web Audio API tones generated on the fly — no audio files shipped — a rising chime for valid, a lower buzz for rejected). A "Recent scans" panel keeps the last 10 scans (time, movie, seat, pass/fail) in memory for the session, cleared on reload.
- **Offline mode:** the device caches a manifest of SHA-256 token hashes (showtimes in the next 24 h) with display data. Offline scans are validated locally, stored in a queue and synchronised with `POST /scanner/sync`. The server replays them in scan order, idempotently by `clientScanId`, and flags `OFFLINE_CONFLICT` when the same ticket was admitted elsewhere first. The UI shows a persistent warning that QR reuse across offline devices is possible until sync.

## 11. Authentication and sessions

- **Passwords:** bcryptjs (cost 12). Minimum 8 characters with a letter and a digit.
- **Identifiers:** email (lower-cased) and phone (normalised to E.164, Arabic-Indic digits accepted) — each unique.
- **OTP:** 6-digit codes from `crypto.randomInt`, stored as HMAC-SHA-256 (`OTP_SECRET`), single-use, expiring (`otpExpiryMinutes`), limited attempts (`otpMaxAttempts`) and resend cooldown (`otpResendCooldownSeconds`) — all configurable by the Super Admin. Requests for unknown accounts receive the same response (no account enumeration).
- **Tokens:** short-lived JWT access token (`JWT_ACCESS_TTL_SECONDS`, default 15 min) with the session id; refresh token = random secret stored as SHA-256 in `Session`. Every refresh **rotates** the token; presenting an already-rotated token revokes the whole session (`REFRESH_REUSED`).
- **Cookie:** the browser keeps the refresh token in an httpOnly, `SameSite=Strict` cookie scoped to the auth path; cookie-based refresh also requires the `X-Requested-With` header (anti-CSRF). The access token lives only in memory.
- **Google sign-in:** the SPA obtains an ID token from Google Identity Services; the API verifies it with `google-auth-library`. A verified Google email links to an existing account with that email; unverified Google emails are rejected.
- **Account deletion:** OTP-confirmed; the wallet must be empty; personal fields are anonymised and sessions revoked while bookings/payments are kept for legal and financial records.

## 12. Authorisation (RBAC)

| Role | Access |
|---|---|
| **Super Admin** | Everything, implicitly. Exclusively: staff accounts, manual password setting, the default permissions of the staff role, platform settings (including taxes/fees and hold duration), notification templates, maintenance. |
| **Staff Scanner** | `tickets.scan`, `box_office.sell`, `bookings.view`, `bookings.cancel` by default (editable by the Super Admin). |
| **Customer** | Own data only. |

There are exactly three roles (the former Admin and Staff Clerk roles were retired). Permission codes (`api/src/common/constants/rbac.ts`): `movies.manage`, `genres.manage`, `halls.manage`, `showtimes.manage`, `showtimes.cancel`, `pricing.manage`, `discounts.manage`, `promo_codes.manage`, `banners.manage`, `bookings.view`, `bookings.manage`, `bookings.cancel`, `box_office.sell`, `tickets.scan`, `customers.view`, `customers.manage`, `payments.view`, `refunds.manage`, `wallet.manage`, `support.manage`, `reports.view`, `audit.view`, `backups.manage`, `backups.restore`.

The frontend hides what a user cannot do, but **every rule is enforced by backend guards**; the E2E suite calls protected endpoints directly with each role to prove it.

## 13. Audit log

`AuditService.record()` is called for every administrative and sensitive operation (movies, showtimes, halls, prices, discounts, promo codes, bookings, users, staff, permissions, settings, payments, refunds, wallet, backups, restores, notifications, maintenance). Each entry stores the actor (user id plus a label that survives account deletion), action, entity and entity id, old and new values (keys such as passwords, secrets, tokens, hashes and OTP codes are redacted), reason, timestamp, IP and device/user agent. There is no update or delete endpoint, and the database triggers in §6 reject `UPDATE`, `DELETE` and `TRUNCATE` for every role.

## 14. Notifications

- **Channels:** email and in-app (SMS is used for OTP only in V1).
- **Events:** booking confirmation, payment confirmation, ticket issued, showtime reminder (default 24 h before, configurable), discount alert, new movie, showtime changed, seat available — plus OTP and backup-failure alerts.
- **Templates:** per event × channel × language, with `{{variables}}` (HTML-escaped in email). The Super Admin can edit, enable/disable, preview, send a test email and restore defaults. Every send is recorded in the delivery log (sent / failed / skipped).
- **Retention:** in-app notifications are kept until the user deletes them.
- **Credentials:** SMTP and SMS gateway credentials live in the `communications` / `smsGateway` settings groups (Super Admin → Settings → Communications / SMS Gateway), not only in environment variables; the legacy `SMTP_*`/`SMS_*` env vars remain a fallback for zero-config deployments when the settings-table group is empty. See §14a.

### 14a. OTP delivery, encrypted settings secrets

- **Email OTP:** `MailService` renders the branded "سلمية سينما" / "Salamiyah Cinema" OTP template (Arabic: `رمز التحقق الخاص بك في سينما سلمية هو: {{code}} — صالح لمدة ال {{minutes}} دقيقة. لا تشارك هذا الرمز مع أحد.`; English: `Your verification code for Salamiyah Cinema is: {{code}} — valid for {{minutes}} minutes. Do not share this code.`) and sends it via Nodemailer, using the `communications` settings group (host, port, secure, user, password, from address) with env-var fallback. `OTP_DEV_ECHO=true` keeps returning the code in the API response in development regardless of delivery success.
- **SMS OTP:** `SmsService` supports three providers selected by the `smsGateway.provider` setting: `MOCK` (development, writes to the in-memory mock outbox), `HTTP` (generic gateway: POSTs `{to, from, text}` as JSON with a bearer token to a configured URL), and `TWILIO` (calls the Twilio Messages REST API directly over `fetch()` — no `twilio` SDK dependency, so it works without any package install). Arabic SMS text: `سينما سلمية: رمز التحقق {{code}} - صالح {{minutes}} دقائق`.
- **Super Admin settings UI:** "Communications" (SMTP host/port/secure/user/password/from, a ✅/❌ live connection-status indicator backed by `transporter.verify()`, and a "Send Test Email" button) and "SMS Gateway" (provider select plus the fields for the chosen provider, a ✅/❌ configured indicator, and a "Send Test SMS" button) sections, both under `GET/PATCH /api/settings/{communications|smsGateway}` plus the dedicated `.../status` and `.../test-email` | `.../test-sms` endpoints.
- **Encryption at rest:** secret fields (`communications.smtpPass`, `smsGateway.httpToken`, `smsGateway.twilioAuthToken`) are encrypted with AES-256-GCM (`api/src/common/utils/secret-crypto.ts`; scrypt-derived per-value key, random salt+IV, format `enc:v1:base64(salt|iv|tag|ciphertext)`) before being written to the `settings` table, using `SETTINGS_ENCRYPTION_KEY` (falls back to `BACKUP_ENCRYPTION_KEY`). `SettingsService.getAllMasked()` (used by `GET /api/settings`) and the audit log never expose the plaintext — secret fields are replaced with a fixed `••••••••` placeholder. Resubmitting that placeholder unchanged (e.g. saving the form without touching the password field) is detected and the stored encrypted value is preserved rather than being overwritten.

## 15. Backups and maintenance

**Backups (manual only in V1).** `pg_dump --format=custom` is streamed through AES-256-GCM (key derived with scrypt from `BACKUP_ENCRYPTION_KEY` and a per-file salt; container `CBK1 | salt | iv | ciphertext | tag`) into `BACKUP_DIR` with mode `0600`. A JSON sidecar keeps metadata so backup records survive a restore. Retention keeps the newest `retentionCount` backups. Failures notify Super Admins.

**Restore** (permission `backups.restore`): checksum and integrity check (GCM tag) → automatic **pre-restore safety backup** → decrypt to a private temp file → `pg_restore --clean --if-exists --no-owner --single-transaction` using a table-of-contents list that skips extension entries (so a regular schema-owner role can restore without owning `btree_gist`) → audit entries written after the backup was taken are re-attached, so the audit trail is never lost → backup catalogue reconciled from the on-disk sidecars → **post-restore verification** (applied migrations, core tables, audit triggers) → audit entry for the outcome. A failure leaves the database unchanged (single transaction) and notifies Super Admins. Because `pg_restore --clean` drops and recreates tables, the API's database role must own the schema (superuser is not required).

**Maintenance.** The Super Admin schedules windows (start, end, bilingual message). A 30-second job and a short per-request cache switch windows to `ACTIVE` and `COMPLETED` automatically; a window can be ended early. While active, customers get `MAINTENANCE_MODE` (503) and see a maintenance page; staff and the admin dashboard remain fully usable.

## 16. Background jobs

`@nestjs/schedule` intervals run inside the API process (disable with `JOBS_ENABLED=false` on extra replicas):

| Job | Interval | Effect |
|---|---|---|
| `hold-expiry` | 30 s | Expire unpaid holds, release seats, send "seat available" alerts to subscribers (`SeatAlert`) |
| `maintenance-transitions` | 30 s | Start/end scheduled maintenance windows |
| `showtime-reminders` | 5 min | Send reminders `reminderHoursBefore` hours before start (once per booking) |
| `showtime-completion` | 10 min | Mark finished showtimes `COMPLETED` |

Jobs are idempotent, so running one scheduler replica is enough and a restart never double-sends.

## 17. Security controls

| Threat | Control |
|---|---|
| SQL injection | Prisma parameterised queries; raw SQL only via tagged templates |
| XSS | React escaping; email variables HTML-escaped; CSP via helmet in production; uploads served with `nosniff` |
| CSRF | Bearer tokens for API calls; refresh cookie is `SameSite=Strict` + `X-Requested-With` check |
| Parameter pollution | `hpp` middleware + strict DTO validation |
| CORS misconfiguration | Explicit allow-list (`CORS_ORIGINS`), credentials only for listed origins |
| Brute force | Per-route throttling; OTP attempt caps and cooldowns; bcrypt cost 12 |
| Token theft | 15-minute access tokens in memory; rotating refresh tokens with reuse detection; sign out everywhere |
| Malicious uploads | Allow-listed kinds, size caps (`UPLOAD_MAX_*_MB`), magic-byte sniffing must match the declared MIME type, random storage names |
| Secret exposure | Secrets only in env; config fails fast if missing in production; `VITE_*` variables contain nothing secret |
| Information leakage | Uniform error envelope; no stack traces; no account enumeration on OTP/reset |

## 18. Frontend

```
client/src/
├── main.tsx            providers: TanStack Query, Router, Toasts, Auth
├── App.tsx             routes; staff/admin pages lazy-loaded into separate chunks
├── app/                auth (session restore + refresh), public settings, toasts with localised errors
├── lib/api.ts          fetch wrapper: bearer token, single-flight refresh on 401, device id header, error mapping
├── components/         Layout (header/footer/admin shell/guards), SeatMap, CrudPage (generic admin CRUD), ui kit
├── i18n/               ar.ts (default) + en.ts, typed against the same shape
└── pages/              Home, Movies, Booking (seat map, checkout, mock gateway, payment return), Account,
                        Auth, Support, staff/ (Scanner, BoxOffice, Bookings), admin/ (Catalogue, Operations, Simple, Platform)
```

- **Localisation:** `ar.ts` is typed as `Dict = typeof en`, so a missing or extra key in either language fails the build; a Vitest test also checks that both languages use the same `{{placeholders}}`. `<html lang dir>` switches between `ar`/`rtl` and `en`/`ltr`; layout uses CSS logical properties so one stylesheet serves both directions. The choice is stored in `localStorage` and on the user profile.
- **Seat map:** level cards first (with availability and price range), then rows/sections. Seats auto-size to fit the widest row; zoom controls and horizontal scrolling handle small screens. Selection is client-only until "Proceed to payment".
- **Design:** dark cinematic palette (deep burgundy-black, curtain red accents) with a light cream/gold theme (toggle in the header, synced to the user profile), Reem Kufi display and Readex Pro text fonts covering Arabic and Latin, responsive from 360 px phones to wide desktops using CSS logical properties throughout (full RTL/LTR support), print stylesheet for tickets.
- **Responsive specifics:** header collapses to a hamburger menu with a slide-in drawer (from the reading-start edge, so the right in Arabic/RTL and the left in English/LTR) below 768 px; the seat map scrolls horizontally with a 28 px seat-size floor and two-finger pinch-to-zoom on touch; the booking/checkout layout and payment method cards stack to one column below ~980 px; the admin sidebar becomes a fixed, horizontally scrollable bottom tab bar below 900 px; the movie poster grid is 1/2/3/4 columns at 360/480/768/1440 px; the staff QR scanner goes full-screen with overlaid controls on phones while a scan is live.
- **Motion (Home and Movies pages only, by design — kept out of booking/checkout/staff screens):** `framer-motion` fades the hero copy in on load and crossfades it between banners; poster rails and the movies grid reveal with a light scroll-triggered stagger and lift slightly on hover. The homepage hero also carries a small `three.js` particle layer (dust drifting through the projector beam, colored from the active theme's `--canvas-*` tokens, lazy-loaded so `three` never weighs down the main bundle). All of it is skipped under `prefers-reduced-motion` and the particle layer is also skipped on small phones; `three` and `framer-motion` were added to `client/package.json` and need `npm install` to be fetched.
- **Errors:** API `code` values map to `errors.*` translations (with `details` interpolated, e.g. the seat labels that were taken).

## 19. Extending the system

| To add… | Do this |
|---|---|
| A hall | Create the hall, levels, sections and seats through the halls API (or extend `halls/layout.ts` for generated layouts). Showtime overlap protection is per hall automatically. |
| A format (3D, IMAX, VIP) | Insert a `ScreeningFormat` with a base price; add format-scoped price rules as needed. |
| A payment provider | Implement `PaymentGateway`, register it in `PaymentsModule`, add its enum value and configuration. |
| An S3-compatible media store | Add a driver behind `StorageService` (`save`, `delete`, `publicUrl`); everything else stores URLs only. |
| A notification event | Add the enum value, default templates in `notification.defaults.ts`, and call `NotificationsService.notify()`. |
| A permission | Add it to `PERMISSION_DEFINITIONS`, re-run the seed, guard routes with `@RequirePermissions()`. |
