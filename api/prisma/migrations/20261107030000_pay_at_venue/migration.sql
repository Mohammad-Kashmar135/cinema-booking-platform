-- Payment redesign: customers pay online with Sham Cash or reserve seats and pay at the cinema.
-- "payAtVenue" marks reservations that wait for staff to confirm the cash payment.
-- The PaymentMethod enum is intentionally left as is so historical MOCK / WALLET payment rows remain valid;
-- the application no longer creates them.
ALTER TABLE "bookings" ADD COLUMN IF NOT EXISTS "payAtVenue" BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS "bookings_payAtVenue_status_holdExpiresAt_idx" ON "bookings" ("payAtVenue", "status", "holdExpiresAt");
