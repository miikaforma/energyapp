-- Run once after the 20261212000000_households migration (ADR-0001):
-- makes the given user OWNER of the household created by the migration.
--
--   psql "$DATABASE_URL" -v owner_email='you@example.com' -f prisma/scripts_manual/household_owner.sql
--
-- Without psql (PowerShell, uses DATABASE_URL like the migrations):
--
--   (Get-Content prisma/scripts_manual/household_owner.sql -Raw) -replace ":'owner_email'", "'you@example.com'" | npx prisma db execute --stdin
--
-- The owner's existing resource grants become redundant (OWNER has MANAGE on
-- every data source of the household) and are removed.

BEGIN;

INSERT INTO "householdMember" ("householdId", "userId", "role", "updatedAt")
SELECT h."id", u."id", 'OWNER', CURRENT_TIMESTAMP
FROM "household" h
CROSS JOIN "user" u
WHERE h."id" = (SELECT min("id") FROM "household")
  AND u."email" = :'owner_email'
ON CONFLICT ("householdId", "userId") DO UPDATE SET "role" = 'OWNER', "updatedAt" = CURRENT_TIMESTAMP;

DELETE FROM "resourceGrant" g
USING "user" u, "serviceAccess" s
WHERE g."userId" = u."id"
  AND u."email" = :'owner_email'
  AND s."accessId" = g."accessId"
  AND s."householdId" = (SELECT min("id") FROM "household");

-- Fails the script (and rolls back) if the email matched no user.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "householdMember" WHERE "role" = 'OWNER') THEN
    RAISE EXCEPTION 'No user with that email: nobody was made OWNER';
  END IF;
END $$;

COMMIT;
