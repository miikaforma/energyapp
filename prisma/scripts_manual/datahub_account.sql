-- Run once after the 20261215000000_datahub_accounts migration (#49): creates
-- a Datahub account for the existing FingridDatahubLogger (the old
-- DATAHUB_ENDPOINT) and links every metering point that has no account yet.
--
--   psql "$DATABASE_URL" -v account_name='Miika' -v endpoint='http://datahub:80' -f prisma/scripts_manual/datahub_account.sql
--
-- Without psql (PowerShell, uses DATABASE_URL like the migrations):
--
--   (Get-Content prisma/scripts_manual/datahub_account.sql -Raw) -replace ":'account_name'", "'Miika'" -replace ":'endpoint'", "'http://datahub:80'" | npx prisma db execute --stdin
--
-- Running it again with the same name only links points added since.

BEGIN;

INSERT INTO "datahubAccount" ("name", "endpoint", "updatedAt")
VALUES (:'account_name', rtrim(:'endpoint', '/'), CURRENT_TIMESTAMP)
ON CONFLICT ("name") DO NOTHING;

UPDATE "meteringPoint"
SET "datahubAccountId" = (SELECT "id" FROM "datahubAccount" WHERE "name" = :'account_name')
WHERE "datahubAccountId" IS NULL;

COMMIT;
