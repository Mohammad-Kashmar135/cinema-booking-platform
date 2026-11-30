# API Reference

Base URL: `/api` (configurable with `API_PREFIX`). Interactive documentation: **Swagger UI at `/api/docs`** and the raw OpenAPI 3 document at `/api/docs-json` when `SWAGGER_ENABLED=true`. A static copy lives in [`openapi.json`](openapi.json) — regenerate it with `cd api && npm run openapi:export`.

## Conventions

| Topic | Convention |
|---|---|
| Format | JSON request and response bodies (`Content-Type: application/json`); uploads use `multipart/form-data` |
| Authentication | `Authorization: Bearer <accessToken>` on every route not marked Public |
| Language | Emails, PDF tickets and in-app notifications use the account's `preferredLanguage` (`ar` default, `en`), set with `PATCH /api/users/me`; API error messages are English and carry a stable `code` for clients to localise |
| Theme | `preferredTheme` (`dark` \| `light`, nullable) on the user profile, set with `PATCH /api/users/me`. `null` means the browser decides (saved `localStorage` choice, else OS `prefers-color-scheme`); signing in on a new device applies the saved profile choice |
| Currency | All amounts are integer **SYP** |
| Percentages | Discount/fee `value` with `type: "PERCENTAGE"` is a whole percent (e.g. `15` = 15%) |
| Dates | ISO 8601 in UTC (`2026-11-07T10:00:00.000Z`); day filters are interpreted in the cinema timezone |
| Pagination | `?page=1&pageSize=20` → `{ items, total, page, pageSize }` |
| Device id | Staff scanners send `X-Device-Id` (also accepted in scan bodies) |
| Request id | Every response carries `X-Request-Id`; include it when reporting problems |
| Validation | Unknown fields are rejected (`400 VALIDATION_FAILED` with the field messages) |

### Authentication flow

```http
POST /api/auth/login                       { "identifier": "customer@salamiyah.local", "password": "Customer123" }
→ 200 { "accessToken": "eyJ…", "accessTokenExpiresIn": 900, "user": { … } }      + Set-Cookie: cb_rt=…; HttpOnly; SameSite=Strict; Path=/api/auth

POST /api/auth/refresh                     (cookie) + header X-Requested-With: XMLHttpRequest
POST /api/auth/refresh                     { "refreshToken": "…" }   ← for non-browser clients (X-Auth-Mode: token at login returns it in the body)
→ 200 { "accessToken": "…" }               the refresh token is rotated on every call; reusing an old one revokes the session

POST /api/auth/logout | /api/auth/logout-all
```

### Booking flow (customer)

```http
GET  /api/showtimes/{id}/seats                                   seat map with states and prices
POST /api/bookings/quote        { showtimeId, seatIds, promoCode? }   price preview (no hold)
POST /api/bookings              { showtimeId, seatIds, promoCode? }   holds seats, starts the timer → booking PENDING_PAYMENT
POST /api/bookings/{id}/checkout { method: "SHAM_CASH" }   # the only self-service method; "pay at the cinema" is staff-only, see POST /api/box-office/bookings
POST /api/bookings/{id}/payments/{paymentId}/verify              server-side verification → CONFIRMED + tickets
GET  /api/tickets/booking/{bookingId}  ·  /pdf                    tickets (one QR per seat)
```

### Error envelope

```json
{
  "statusCode": 409,
  "code": "SEAT_ALREADY_BOOKED",
  "message": "Some seats are no longer available",
  "details": { "seats": ["A37"] },
  "requestId": "3c979e05-288e-4ce2-9061-2373eae3f3c7",
  "path": "/api/bookings",
  "timestamp": "2026-11-06T19:08:09.991Z"
}
```

Clients should branch on `code`, not on `message`. Generic codes come from the HTTP status (`BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `TOO_MANY_REQUESTS`, `SERVICE_UNAVAILABLE`); database rule violations map to `UNIQUE_CONSTRAINT`, `RELATION_CONSTRAINT`, `CHECK_CONSTRAINT`, `SHOWTIME_OVERLAP` and `IMMUTABLE_RECORD`; `MAINTENANCE_MODE` (503) signals an active maintenance window. Domain codes (e.g. `HOLD_EXPIRED`, `WALLET_INSUFFICIENT`, `PROMO_USER_LIMIT`, `REFUND_EXCEEDS_PAYMENT`, `OTP_LOCKED`) are listed with their Arabic and English texts in `client/src/i18n/en.ts` and `ar.ts` under `errors`.

### Rate limits (per client IP, per minute; configurable)

| Endpoints | Default | Variable |
|---|---|---|
| Everything | 300 | `THROTTLE_LIMIT` |
| Login, register, Google sign-in | 10 | `THROTTLE_AUTH_LIMIT` |
| OTP request/verify/login, password reset, contact verification | 5 | `THROTTLE_OTP_LIMIT` |
| Session refresh | 60 | `THROTTLE_REFRESH_LIMIT` |

## Endpoints

_165 operations across 26 groups — generated from `docs/openapi.json`._

### admin

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/admin/dashboard` | Bearer | Operational overview for the admin dashboard |
| `GET` | `/api/admin/staff` | Bearer | List staff accounts (Super Admin) |
| `POST` | `/api/admin/staff` | Bearer | Create a staff account (STAFF_SCANNER) with a password set by the Super Admin |
| `PATCH` | `/api/admin/staff/{id}` | Bearer |  |
| `POST` | `/api/admin/staff/{id}/password` | Bearer | Manually set a staff password (revokes their sessions) |

### audit-log

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/audit-logs` | Bearer | Search the immutable audit trail |

### auth

| Method | Path | Auth | Summary |
|---|---|---|---|
| `POST` | `/api/auth/google` | Public | Sign in / sign up with a Google ID token |
| `POST` | `/api/auth/google/link` | Bearer | Link a Google account to the current user |
| `POST` | `/api/auth/login` | Public | Login with email or phone + password |
| `POST` | `/api/auth/logout` | Bearer | Revoke the current session |
| `POST` | `/api/auth/logout-all` | Bearer | Revoke every session of the current user |
| `GET` | `/api/auth/me` | Bearer | Current user profile, roles and effective permissions |
| `POST` | `/api/auth/otp/login` | Public | Passwordless login with a one-time code |
| `POST` | `/api/auth/otp/request` | Public | Request a passwordless-login or password-reset code |
| `POST` | `/api/auth/password/change` | Bearer |  |
| `POST` | `/api/auth/password/reset` | Public | Reset password with a one-time code (revokes all sessions) |
| `GET` | `/api/auth/providers` | Public | Which sign-in providers are enabled |
| `POST` | `/api/auth/refresh` | Public | Rotate the refresh token and obtain a new access token |
| `POST` | `/api/auth/register` | Public | Register with email and/or phone + password; sends a verification OTP |
| `GET` | `/api/auth/sessions` | Bearer |  |
| `POST` | `/api/auth/verify/confirm` | Bearer |  |
| `POST` | `/api/auth/verify/request` | Bearer | Send an email or SMS verification code |

### backups

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/backups` | Bearer |  |
| `POST` | `/api/backups` | Bearer | Create an encrypted manual backup (retention policy applied afterwards) |
| `GET` | `/api/backups/verify/current` | Bearer | Run the database verification checks |
| `GET` | `/api/backups/{id}/download` | Bearer | Download the encrypted backup file for off-site storage |
| `POST` | `/api/backups/{id}/restore` | Bearer | Restore (pre-restore safety backup + verification). Body: {"confirm":"RESTORE"} |

### bookings

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/bookings` | Bearer | Search bookings by number, customer name, email or phone |
| `POST` | `/api/bookings` | Bearer | Proceed to payment: atomically hold the seats and start the hold timer |
| `GET` | `/api/bookings/best-seats/{showtimeId}` | Bearer | "Best available seats" suggestion |
| `GET` | `/api/bookings/my` | Bearer | My bookings |
| `POST` | `/api/bookings/quote` | Bearer | Price breakdown (seat prices, best single discount, fees, tax, total) without holding seats |
| `GET` | `/api/bookings/{id}` | Bearer |  |
| `POST` | `/api/bookings/{id}/cancel` | Bearer | Box-office cancellation by authorised staff (customers cannot cancel online) |
| `POST` | `/api/bookings/{id}/checkout` | Bearer | Start a Sham Cash payment (the only self-service checkout method) |
| `PATCH` | `/api/bookings/{id}/correction` | Bearer | Correct customer details (reason mandatory, audited) |
| `DELETE` | `/api/bookings/{id}/hold` | Bearer | Abandon an unpaid hold (releases the seats) |
| `POST` | `/api/bookings/{id}/move-seat` | Bearer | Move a sold seat to another available seat (reason mandatory, audited) |
| `POST` | `/api/bookings/{id}/payments/{paymentId}/verify` | Bearer | Backend verification with the provider; tickets are issued only on success |
| `POST` | `/api/bookings/{id}/resend-tickets` | Bearer |  |

### box-office

| Method | Path | Auth | Summary |
|---|---|---|---|
| `POST` | `/api/box-office/bookings` | Bearer | Walk-in sale (customer name + phone required, email optional); Cash or Sham Cash sells and issues tickets immediately, PAY_AT_CINEMA reserves for the customer to pay minutes later (staff-only) |
| `POST` | `/api/box-office/quote` | Bearer |  |

### discounts

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/discounts` | Bearer |  |
| `POST` | `/api/discounts` | Bearer |  |
| `GET` | `/api/discounts/active` | Public | Currently active automatic discounts |
| `DELETE` | `/api/discounts/{id}` | Bearer |  |
| `PATCH` | `/api/discounts/{id}` | Bearer |  |

### genres

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/genres` | Public | List genres |
| `POST` | `/api/genres` | Bearer |  |
| `DELETE` | `/api/genres/{id}` | Bearer |  |
| `PATCH` | `/api/genres/{id}` | Bearer |  |

### halls

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/halls` | Public | Active halls with levels and sections |
| `POST` | `/api/halls` | Bearer | Create an additional hall with its seat layout |
| `GET` | `/api/halls/admin/all` | Bearer |  |
| `GET` | `/api/halls/seat-blocks` | Bearer |  |
| `POST` | `/api/halls/seat-blocks` | Bearer | Block seats for one showtime, or for all showtimes when explicitly requested |
| `DELETE` | `/api/halls/seat-blocks/{id}` | Bearer |  |
| `PATCH` | `/api/halls/{id}` | Bearer |  |
| `GET` | `/api/halls/{id}/layout` | Public | Seat map: levels → rows/sections → seats |
| `PATCH` | `/api/halls/{id}/seats/{seatId}` | Bearer | Activate/deactivate a physical seat |

### health

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/health` | Public | Liveness + database connectivity |

### homepage

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/homepage` | Public | Hero, currently showing, upcoming, most watched and promotional banners |
| `GET` | `/api/homepage/banners` | Bearer |  |
| `POST` | `/api/homepage/banners` | Bearer |  |
| `PUT` | `/api/homepage/banners/order` | Bearer |  |
| `DELETE` | `/api/homepage/banners/{id}` | Bearer |  |
| `PATCH` | `/api/homepage/banners/{id}` | Bearer |  |
| `POST` | `/api/homepage/banners/{id}/image` | Bearer |  |

### maintenance

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/maintenance` | Bearer |  |
| `POST` | `/api/maintenance` | Bearer | Schedule a maintenance window (starts and ends automatically) |
| `GET` | `/api/maintenance/status` | Public | Current/upcoming maintenance window |
| `POST` | `/api/maintenance/{id}/end` | Bearer | End early (or cancel if not yet started) |

### movies

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/movies` | Public | Browse published movies (search, genre, status, language, date filters) |
| `POST` | `/api/movies` | Bearer |  |
| `GET` | `/api/movies/admin/list` | Bearer | All movies including drafts (admin) |
| `DELETE` | `/api/movies/{id}` | Bearer |  |
| `GET` | `/api/movies/{id}` | Public | Movie details with media and upcoming showtimes |
| `PATCH` | `/api/movies/{id}` | Bearer |  |
| `POST` | `/api/movies/{id}/media` | Bearer | Attach external image/trailer/poster URL |
| `POST` | `/api/movies/{id}/media/upload` | Bearer | Upload a gallery image or trailer video (stored outside PostgreSQL) |
| `DELETE` | `/api/movies/{id}/media/{mediaId}` | Bearer |  |
| `POST` | `/api/movies/{id}/poster` | Bearer |  |
| `POST` | `/api/movies/{id}/publish` | Bearer | Publish or unpublish; optionally notify customers of a new movie |

### notifications

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/notifications` | Bearer | My in-app notifications (retained until deleted) |
| `GET` | `/api/notifications/admin/deliveries` | Bearer | Delivery logs |
| `GET` | `/api/notifications/admin/templates` | Bearer | Templates, per-type channel configuration and template variables |
| `POST` | `/api/notifications/admin/templates/restore` | Bearer |  |
| `POST` | `/api/notifications/admin/templates/{type}/preview` | Bearer |  |
| `POST` | `/api/notifications/admin/templates/{type}/restore` | Bearer |  |
| `POST` | `/api/notifications/admin/templates/{type}/test` | Bearer | Send a test email rendered with sample variables |
| `PUT` | `/api/notifications/admin/templates/{type}/{channel}` | Bearer |  |
| `PATCH` | `/api/notifications/admin/types/{type}` | Bearer | Enable/disable a notification type and choose its channels |
| `POST` | `/api/notifications/read-all` | Bearer |  |
| `POST` | `/api/notifications/seat-alerts` | Bearer | Get notified when seats become available for a showtime |
| `DELETE` | `/api/notifications/seat-alerts/{showtimeId}` | Bearer |  |
| `DELETE` | `/api/notifications/{id}` | Bearer |  |
| `POST` | `/api/notifications/{id}/read` | Bearer |  |

### payments

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/payments` | Bearer |  |
| `GET` | `/api/payments/methods` | Public | Available payment methods |
| `POST` | `/api/payments/webhooks/sham-cash` | Public | Sham Cash asynchronous notification (signature-verified, re-verified server-side) |
| `GET` | `/api/payments/{id}` | Bearer |  |
| `GET` | `/api/payments/{id}/checkout` | Bearer | Checkout details for the hosted (mock) payment page — owner only |
| `GET` | `/api/box-office/awaiting-payment` | `box_office.sell` | Reservations waiting for payment at the cinema |
| `POST` | `/api/box-office/bookings/{id}/confirm-cash` | `box_office.sell` | Collect cash / Sham Cash for a reservation and issue tickets |
| `POST` | `/api/payments/{id}/refunds` | Bearer | Refund part or all of a payment (cumulative refunds capped at the payment amount) |

### permissions

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/permissions` | Bearer | Permission catalogue (codes with Arabic/English descriptions) |

### promo-codes

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/promo-codes` | Bearer |  |
| `POST` | `/api/promo-codes` | Bearer |  |
| `DELETE` | `/api/promo-codes/{id}` | Bearer |  |
| `PATCH` | `/api/promo-codes/{id}` | Bearer |  |

### reports

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/reports/best-selling` | Bearer |  |
| `GET` | `/api/reports/export` | Bearer | Export a report as Excel (.xlsx) or PDF |
| `GET` | `/api/reports/levels` | Bearer | Ground Floor vs Balcony performance |
| `GET` | `/api/reports/movies` | Bearer | Revenue by movie |
| `GET` | `/api/reports/overview` | Bearer | Sales overview: revenue, tickets, refunds, occupancy |
| `GET` | `/api/reports/payments` | Bearer | Successful vs failed payments |
| `GET` | `/api/reports/showtimes` | Bearer | Revenue and occupancy by showtime |

### roles

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/roles` | Bearer | List roles with their default permissions (Super Admin) |
| `PUT` | `/api/roles/{code}/permissions` | Bearer | Set default permissions of a staff role (Super Admin) |

### scanner

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/scanner/logs` | Bearer | Scan audit log (own scans; all scans with bookings.view) |
| `GET` | `/api/scanner/manifest` | Bearer | Hashed ticket manifest (showtimes in the next 24h) for offline validation |
| `POST` | `/api/scanner/scan` | Bearer | Validate a ticket QR and mark it used (duplicate scans are rejected); response includes enriched movie/showtime/hall/seat, customer name (or "Walk-in") and payment method |
| `POST` | `/api/scanner/sync` | Bearer | Synchronise the offline scan queue with conflict detection |

### settings

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/settings` | Bearer | All platform settings (Super Admin); secret fields (SMTP password, SMS tokens) are masked |
| `POST` | `/api/settings/logo` | Bearer |  |
| `GET` | `/api/settings/public` | Public | Public cinema identity, currency, fees and booking limits |
| `PATCH` | `/api/settings/{group}` | Bearer | Update one settings group (Super Admin) |
| `GET` | `/api/settings/communications/status` | Bearer | Whether SMTP is configured and a live connection check (✅/❌) |
| `POST` | `/api/settings/communications/test-email` | Bearer | Send a test email with the current SMTP settings |
| `GET` | `/api/settings/sms-gateway/status` | Bearer | Whether an SMS gateway is configured (✅/❌) |
| `POST` | `/api/settings/sms-gateway/test-sms` | Bearer | Send a test SMS with the current gateway settings |

### showtimes

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/showtimes` | Public | Upcoming showtimes (filter by movie and cinema-local date range) |
| `POST` | `/api/showtimes` | Bearer | Create a showtime; end time = start + movie duration, overlap-protected incl. cleaning buffer |
| `GET` | `/api/showtimes/admin/list` | Bearer |  |
| `GET` | `/api/showtimes/formats` | Public | Active screening formats |
| `POST` | `/api/showtimes/formats` | Bearer | Add a screening format (e.g. 3D, IMAX, VIP) with its base price |
| `GET` | `/api/showtimes/formats/all` | Bearer |  |
| `PATCH` | `/api/showtimes/formats/{id}` | Bearer |  |
| `GET` | `/api/showtimes/price-rules` | Bearer |  |
| `POST` | `/api/showtimes/price-rules` | Bearer | Create a format/movie/showtime price, optionally per level (balcony) or row/section |
| `DELETE` | `/api/showtimes/price-rules/{id}` | Bearer |  |
| `PATCH` | `/api/showtimes/price-rules/{id}` | Bearer |  |
| `GET` | `/api/showtimes/{id}` | Public |  |
| `PATCH` | `/api/showtimes/{id}` | Bearer |  |
| `POST` | `/api/showtimes/{id}/cancel` | Bearer | Cancel a showtime: full refund or wallet credit for every booking |
| `GET` | `/api/showtimes/{id}/seats` | Public | Seat map with Available / Held / Sold / Blocked states and prices |

### support

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/support/admin/tickets` | Bearer |  |
| `GET` | `/api/support/contact` | Public | WhatsApp contact (number + prefilled message) and categories |
| `GET` | `/api/support/tickets` | Bearer | My support tickets |
| `POST` | `/api/support/tickets` | Bearer |  |
| `GET` | `/api/support/tickets/{id}` | Bearer |  |
| `POST` | `/api/support/tickets/{id}/messages` | Bearer |  |
| `PATCH` | `/api/support/tickets/{id}/status` | Bearer |  |

### tickets

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/tickets/booking/{bookingId}` | Bearer |  |
| `GET` | `/api/tickets/booking/{bookingId}/pdf` | Bearer | Download printable PDF tickets |
| `GET` | `/api/tickets/my` | Bearer | My tickets (each seat has its own QR code) |

### users

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/users` | Bearer | Search customers |
| `PATCH` | `/api/users/me` | Bearer | Update name and language preference |
| `DELETE` | `/api/users/me/avatar` | Bearer |  |
| `POST` | `/api/users/me/avatar` | Bearer |  |
| `POST` | `/api/users/me/delete/confirm` | Bearer | Confirm deletion with the OTP — anonymises personal data, keeps financial records |
| `POST` | `/api/users/me/delete/request` | Bearer | Request an OTP to confirm account deletion |
| `POST` | `/api/users/me/email` | Bearer |  |
| `POST` | `/api/users/me/phone` | Bearer |  |
| `GET` | `/api/users/{id}` | Bearer |  |
| `PATCH` | `/api/users/{id}/status` | Bearer | Enable, disable or ban a customer (reason recorded) |

### wallet

| Method | Path | Auth | Summary |
|---|---|---|---|
| `GET` | `/api/wallet` | Bearer | My wallet balance and ledger |
| `GET` | `/api/wallet/users/{userId}` | Bearer |  |
| `POST` | `/api/wallet/users/{userId}/adjust` | Bearer | Manual credit/debit with mandatory reason (audited) |

