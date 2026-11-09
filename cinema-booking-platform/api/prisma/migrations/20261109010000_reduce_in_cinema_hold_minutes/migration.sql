-- Reduce the "pay at the cinema" seat-hold duration from 30 to 5 minutes, per operator request.
-- The seed script only CREATEs missing settings rows (upsert ... update: {}), so a deployed
-- database that already has a "booking" settings row keeps its old inCinemaHoldMinutes value
-- forever unless backfilled here. Only touches the value when it is still the old default (30),
-- so an operator who already customised this setting through the admin panel is left untouched.
-- Idempotent: re-running this is a no-op once the value is 5 (or anything other than 30).

UPDATE "settings"
SET "value" = jsonb_set("value", '{inCinemaHoldMinutes}', '5', false)
WHERE "key" = 'booking'
  AND ("value" ->> 'inCinemaHoldMinutes') = '30';
