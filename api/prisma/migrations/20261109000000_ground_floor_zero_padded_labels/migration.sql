-- Ground Floor seat labels now carry a zero-padded 2-digit number, matching the Balcony's visual
-- weight (e.g. "A01" instead of "A1", through "A90"), per the customer-facing labelling request.
-- Only the label column changes — seat ids, numbers, sortOrder and all bookings/tickets/blocks
-- referencing a seat by id are untouched. Historical BookingSeat.seatLabel snapshots on past
-- bookings are intentionally left as they were (what the customer was actually sold at the time).
-- The Balcony (SECTION style, already zero-padded as D1-01…D3-16) is not touched.
-- Idempotent: the IS DISTINCT FROM guard makes re-running this a no-op.

UPDATE "seats" st
SET "label" = sec."code" || lpad(st."number"::text, 2, '0')
FROM "hall_sections" sec
JOIN "hall_levels" lv ON lv."id" = sec."levelId" AND lv."code" = 'GROUND'
WHERE st."sectionId" = sec."id"
  AND sec."code" IN ('A', 'B', 'C')
  AND st."label" IS DISTINCT FROM (sec."code" || lpad(st."number"::text, 2, '0'));
