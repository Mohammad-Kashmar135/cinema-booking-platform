-- Rebrand "Cinema City" -> "Salamiyah Cinema" (سلمية سينما) in databases seeded before the rebrand.
-- The seed only inserts missing settings (it never overwrites), so existing rows are updated here —
-- but ONLY where the value is still the old factory default, so anything an admin customised is kept.
-- Fresh databases have no settings rows yet (the seed creates them with the new defaults): no-op there.

UPDATE "settings"
SET "value" = jsonb_set("value", '{nameEn}', '"Salamiyah Cinema"')
WHERE "key" = 'cinema' AND "value"->>'nameEn' = 'Cinema City';

UPDATE "settings"
SET "value" = jsonb_set("value", '{nameAr}', '"سلمية سينما"')
WHERE "key" = 'cinema' AND "value"->>'nameAr' = 'سينما المدينة';

UPDATE "settings"
SET "value" = jsonb_set("value", '{email}', '"info@salamiyah.local"')
WHERE "key" = 'cinema' AND "value"->>'email' = 'info@cinema.local';

UPDATE "settings"
SET "value" = jsonb_set("value", '{messageEn}', '"Hello Salamiyah Cinema, I need help with my booking."')
WHERE "key" = 'whatsapp' AND "value"->>'messageEn' = 'Hello, I need help with my booking.';

UPDATE "settings"
SET "value" = jsonb_set("value", '{messageAr}', '"مرحباً سلمية سينما، أحتاج إلى مساعدة بخصوص حجزي."')
WHERE "key" = 'whatsapp' AND "value"->>'messageAr' = 'مرحباً، أحتاج إلى مساعدة بخصوص حجزي.';
