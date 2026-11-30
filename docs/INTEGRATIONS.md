# External Integrations

The platform runs end-to-end in development without any third-party account: online Sham Cash payments go through a built-in simulation, and email/SMS go to a mock outbox written to the API log. This page lists exactly what each external provider needs before production.

| Integration | Required for | Works without it? |
|---|---|---|
| Sham Cash merchant API | Real online Sham Cash payments | Yes, by default — `SHAM_CASH_MOCK=true` (the default) simulates the gateway so checkout, box-office recording and tickets all work |
| SMTP server | Email OTP, booking/ticket emails, reminders, staff alerts | Development only (mock outbox) |
| SMS gateway | Phone OTP (verification, passwordless login, reset) | Development only (mock outbox) |
| Google OAuth client | "Sign in with Google" | Yes — the button is hidden when not configured |

---

## Sham Cash (online payments)

**Status: simulated by default, adapter ready for real merchant credentials once the official API documentation is available.**

Implemented (`api/src/modules/payments/gateway/sham-cash.gateway.ts`):

- `ShamCashGateway` implements the `PaymentGateway` contract (`createIntent`, `verify`, `refund`) used by bookings, refunds and showtime cancellations — nothing above it needs to change between simulated and real mode.
- It is **enabled** either when real credentials (`SHAM_CASH_API_BASE_URL`, `SHAM_CASH_MERCHANT_ID`, `SHAM_CASH_API_KEY`) are set, or when the built-in simulation is on (`SHAM_CASH_MOCK`, default `true`). Real credentials always take priority over the simulation. Set `SHAM_CASH_MOCK=false` (with no real credentials) to make online Sham Cash report itself disabled, the same way it did before this flag existed — the checkout then shows Sham Cash as "available at the box office".
- In simulated mode, `createIntent` skips the external redirect and sends the customer straight to the existing `/checkout/return/:paymentId` return page, and `verify` reports `SUCCEEDED` immediately using the amount/currency it stashed on the payment at intent time; `refund` is logged and reported as succeeded without a real call.
- Webhook endpoint `POST /api/payments/webhooks/sham-cash` (real mode only) verifies an HMAC signature (`x-signature` header, `SHAM_CASH_WEBHOOK_SECRET`) over the raw body, and then **re-verifies** the payment with the provider before issuing tickets — a webhook alone never confirms a booking.
- Refunds call the provider and are capped by the same cumulative-refund rule as every other method.

To go live:

1. Obtain merchant credentials and the official API documentation from Sham Cash.
2. Set in `api/.env`:
   ```env
   SHAM_CASH_API_BASE_URL=https://…
   SHAM_CASH_MERCHANT_ID=…
   SHAM_CASH_API_KEY=…
   SHAM_CASH_WEBHOOK_SECRET=…
   ```
3. Align the placeholder HTTP contract with the documentation. It is isolated in four methods of `sham-cash.gateway.ts`: `createIntent` (currently `POST /payments` → `{ id, checkout_url }`), `verify` (`GET /payments/{id}` → `{ status, amount, currency }`), `refund` (`POST /payments/{id}/refunds`) and `verifyWebhookSignature`. Status mapping (`paid`/`succeeded` → SUCCEEDED, `failed`/`cancelled` → FAILED, otherwise PENDING) is in `verify`.
4. Register the webhook URL `https://<your-domain>/api/payments/webhooks/sham-cash` with Sham Cash.
5. Run a real low-value transaction and a refund in a staging environment, and confirm the amount check in `verify()` matches the provider's amount format (integer SYP).

Box-office Sham Cash payments (staff record the customer's Sham Cash transfer reference) are fully implemented today and need none of the above.

## SMTP (email)

Implemented with Nodemailer (`api/src/infrastructure/messaging/mail.service.ts`). Templates are bilingual and editable by the Super Admin; tickets are attached as PDF; every send is written to the delivery log.

```env
SMTP_HOST=smtp.example.com
SMTP_PORT=587
SMTP_SECURE=false            # true for port 465
SMTP_USER=…
SMTP_PASS=…
MAIL_FROM="Salamiyah Cinema <no-reply@your-domain>"
```

- Credentials exist **only** in environment variables — the admin dashboard shows whether SMTP is configured but never the values.
- Configure SPF, DKIM and DMARC for the sender domain so tickets do not land in spam.
- After configuring, use *Admin → Notifications → Send test email*; the delivery log shows the provider response.

## SMS gateway (OTP)

Implemented behind `SmsService` (`api/src/infrastructure/messaging/sms.service.ts`):

- `SMS_PROVIDER=mock` (development): the message is written to the API log.
- `SMS_PROVIDER=http`: a generic JSON driver posts `{ to, from, text }` with `Authorization: Bearer <SMS_HTTP_TOKEN>` to `SMS_HTTP_URL`.

```env
SMS_PROVIDER=http
SMS_HTTP_URL=https://gateway.example.com/send
SMS_HTTP_TOKEN=…
SMS_SENDER=Salamiyah
```

If your provider expects a different payload or authentication scheme (query-string key, form encoding, Unicode flag for Arabic text), adapt `sendViaHttp()` — it is the only provider-specific code. Phone numbers are already normalised to E.164 (e.g. `+9639XXXXXXXX`). In V1, SMS is used for OTP only.

## Google sign-in

Implemented with Google Identity Services on the client and ID-token verification (`google-auth-library`) on the API. A verified Google email links to an existing account with the same email; unverified emails are rejected.

1. Google Cloud Console → *APIs & Services → Credentials → Create OAuth client ID → Web application*.
2. Add your production origin (e.g. `https://cinema.example.com`) and `http://localhost:5173` for development to *Authorised JavaScript origins*.
3. Set `GOOGLE_CLIENT_ID=<client-id>.apps.googleusercontent.com` in `api/.env`. The client reads it from `GET /api/auth/providers`, so `VITE_GOOGLE_CLIENT_ID` can stay empty.
4. Configure the OAuth consent screen (app name, logo, support email) and publish it.

## Checklist before launch

- [ ] `NODE_ENV=production`, `SHAM_CASH_MOCK=false` when real credentials are not configured, `OTP_DEV_ECHO` unset, `SEED_SAMPLE_DATA=false`
- [ ] SMTP configured and a test email delivered
- [ ] SMS gateway configured and an OTP received on a real Syrian number
- [ ] Sham Cash contract aligned, webhook registered, a real payment and refund verified in staging
- [ ] Google client ID configured for the production origin (optional)
