-- Rearrange the Ground Floor of HALL-1 from 3 rows x 80 seats to 3 rows x 90 seats
-- (10 groups of 9 side by side), 270 seats, in place and without deleting anything:
--
--   * A1–A80, B1–B80, C1–C80 keep their ids, so existing bookings, tickets and blocks stay valid;
--   * A81–A90, B81–B90, C81–C90 are added (they inherit level/section pricing automatically);
--   * only the Ground Floor seats' "sortOrder" is rewritten so the new seats sit in row order.
--     It is shifted down by 30 (A1 = -30 … C90 = 239) so the Balcony seats (240–289) keep their
--     records exactly as they are. Only the relative order matters; nothing depends on absolute values.
--
-- The Balcony (D1-01…D3-16, 50 seats) is not touched at all. The 10-group aisles are presentational
-- (derived from the seat number), so no schema change is needed. Idempotent: safe to run again.
-- Fresh databases have no HALL-1 yet (the seed creates it with the new layout), so this is a no-op there.

INSERT INTO "seats" ("id", "hallId", "levelId", "sectionId", "label", "number", "sortOrder", "isActive")
SELECT gen_random_uuid(),
       h."id",
       l."id",
       s."id",
       s."code" || n.n,
       n.n,
       (CASE s."code" WHEN 'A' THEN 0 WHEN 'B' THEN 1 ELSE 2 END) * 90 + n.n - 1 - 30,
       true
FROM "halls" h
JOIN "hall_levels" l ON l."hallId" = h."id" AND l."code" = 'GROUND'
JOIN "hall_sections" s ON s."levelId" = l."id" AND s."code" IN ('A', 'B', 'C')
CROSS JOIN generate_series(81, 90) AS n(n)
WHERE h."code" = 'HALL-1'
ON CONFLICT ("hallId", "label") DO NOTHING;

UPDATE "seats" st
SET "sortOrder" = (CASE sec."code" WHEN 'A' THEN 0 WHEN 'B' THEN 1 ELSE 2 END) * 90 + st."number" - 1 - 30
FROM "hall_sections" sec
JOIN "hall_levels" lv ON lv."id" = sec."levelId" AND lv."code" = 'GROUND'
JOIN "halls" h ON h."id" = lv."hallId" AND h."code" = 'HALL-1'
WHERE st."sectionId" = sec."id"
  AND sec."code" IN ('A', 'B', 'C')
  AND st."sortOrder" IS DISTINCT FROM (CASE sec."code" WHEN 'A' THEN 0 WHEN 'B' THEN 1 ELSE 2 END) * 90 + st."number" - 1 - 30;
