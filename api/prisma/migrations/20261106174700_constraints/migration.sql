-- Constraints that Prisma's schema language cannot express.

-- 1) Overlapping showtimes in the same hall are impossible at the database level.
--    [startsAt, blockedUntil) includes the cleaning buffer. Cancelled showtimes are ignored.
CREATE EXTENSION IF NOT EXISTS btree_gist;

ALTER TABLE "showtimes"
  ADD CONSTRAINT "showtimes_valid_interval" CHECK ("endsAt" > "startsAt" AND "blockedUntil" >= "endsAt");

ALTER TABLE "showtimes"
  ADD CONSTRAINT "showtimes_no_overlap_per_hall"
  EXCLUDE USING gist (
    "hallId" WITH =,
    tsrange("startsAt", "blockedUntil", '[)') WITH &&
  ) WHERE ("status" <> 'CANCELLED');

-- 2) A seat can be HELD or SOLD by at most one booking per showtime (double-booking guard).
CREATE UNIQUE INDEX "booking_seats_active_seat_unique"
  ON "booking_seats" ("showtimeId", "seatId")
  WHERE "status" IN ('HELD', 'SOLD');

-- 3) A seat can be blocked at most once for a given showtime, and at most once globally.
CREATE UNIQUE INDEX "seat_blocks_showtime_unique"
  ON "seat_blocks" ("seatId", "showtimeId") WHERE "showtimeId" IS NOT NULL;
CREATE UNIQUE INDEX "seat_blocks_global_unique"
  ON "seat_blocks" ("seatId") WHERE "showtimeId" IS NULL;

-- 4) Money sanity checks.
ALTER TABLE "wallets" ADD CONSTRAINT "wallets_balance_non_negative" CHECK ("balance" >= 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_non_negative" CHECK ("amount" >= 0);
ALTER TABLE "payments" ADD CONSTRAINT "payments_refund_not_exceeding_amount"
  CHECK ("refundedAmount" >= 0 AND "refundedAmount" <= "amount");
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_amount_positive" CHECK ("amount" > 0);
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_amounts_non_negative"
  CHECK ("subtotal" >= 0 AND "discountAmount" >= 0 AND "serviceFee" >= 0 AND "tax" >= 0 AND "total" >= 0);
ALTER TABLE "booking_seats" ADD CONSTRAINT "booking_seats_price_non_negative" CHECK ("price" >= 0);
ALTER TABLE "price_rules" ADD CONSTRAINT "price_rules_amount_non_negative" CHECK ("amount" >= 0);
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_usage_within_limit"
  CHECK ("maxTotalUses" IS NULL OR "usedCount" <= "maxTotalUses");
ALTER TABLE "discounts" ADD CONSTRAINT "discounts_value_positive" CHECK ("value" > 0);
ALTER TABLE "promo_codes" ADD CONSTRAINT "promo_codes_value_positive" CHECK ("value" > 0);

-- 5) Audit logs are append-only. Any UPDATE, DELETE or TRUNCATE raises an error,
--    regardless of which application role issues it.
CREATE OR REPLACE FUNCTION audit_logs_block_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only (% blocked)', TG_OP
    USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_no_update_delete
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_block_mutation();

CREATE TRIGGER audit_logs_no_truncate
  BEFORE TRUNCATE ON "audit_logs"
  FOR EACH STATEMENT EXECUTE FUNCTION audit_logs_block_mutation();
