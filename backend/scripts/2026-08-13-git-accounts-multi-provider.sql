-- Renames github_accounts -> git_accounts and generalises the provider-specific
-- id columns so Bitbucket accounts can live alongside GitHub ones.
--
-- Run this ONCE against an existing database BEFORE starting the backend.
-- TypeORM's synchronize would otherwise read the renames as "drop the old table,
-- create a new one" and take every connected account and repository with it.
--
--   psql "$DATABASE_URL" -f scripts/2026-08-13-git-accounts-multi-provider.sql
--
-- Idempotent: safe to re-run, and a no-op on a fresh database where synchronize
-- has already created the new shape.

BEGIN;

-- 1. github_accounts -> git_accounts -----------------------------------------

ALTER TABLE IF EXISTS github_accounts RENAME TO git_accounts;

ALTER TABLE IF EXISTS git_accounts
  ADD COLUMN IF NOT EXISTS provider varchar NOT NULL DEFAULT 'github',
  ADD COLUMN IF NOT EXISTS "refreshTokenEncrypted" text,
  ADD COLUMN IF NOT EXISTS "tokenExpiresAt" timestamptz;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'git_accounts' AND column_name = 'githubUserId'
  ) THEN
    ALTER TABLE git_accounts RENAME COLUMN "githubUserId" TO "providerAccountId";
    ALTER TABLE git_accounts
      ALTER COLUMN "providerAccountId" TYPE varchar USING "providerAccountId"::varchar;
  END IF;
END $$;

-- 2. repositories ------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'repositories' AND column_name = 'githubAccountId'
  ) THEN
    ALTER TABLE repositories RENAME COLUMN "githubAccountId" TO "gitAccountId";
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'repositories' AND column_name = 'githubRepoId'
  ) THEN
    ALTER TABLE repositories RENAME COLUMN "githubRepoId" TO "providerRepoId";
    ALTER TABLE repositories
      ALTER COLUMN "providerRepoId" TYPE varchar USING "providerRepoId"::varchar;
  END IF;
END $$;

-- 3. Drop the old unique constraints; synchronize recreates them over the new
--    column names on the next boot.

DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT con.conname
    FROM pg_constraint con
    JOIN pg_class rel ON rel.oid = con.conrelid
    JOIN pg_attribute att
      ON att.attrelid = rel.oid AND att.attnum = ANY (con.conkey)
    WHERE rel.relname IN ('git_accounts', 'repositories')
      AND con.contype = 'u'
      AND att.attname IN ('providerAccountId', 'providerRepoId')
    GROUP BY con.conname
  LOOP
    EXECUTE format('ALTER TABLE repositories DROP CONSTRAINT IF EXISTS %I', constraint_name);
    EXECUTE format('ALTER TABLE git_accounts DROP CONSTRAINT IF EXISTS %I', constraint_name);
  END LOOP;
END $$;

COMMIT;
