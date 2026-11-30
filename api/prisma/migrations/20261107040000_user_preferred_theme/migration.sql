-- Dark / light theme choice synced to the user profile (null = no saved choice).
DO $$ BEGIN
  CREATE TYPE "ThemePreference" AS ENUM ('dark', 'light');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "preferredTheme" "ThemePreference";
