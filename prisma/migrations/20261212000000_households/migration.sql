-- Household tenancy and app-owned authorization (ADR-0001, issue #41).
-- Grants move from the Keycloak `access-id` attribute (synced into
-- "userAccess" at sign-in) into households, members and resource grants.
-- "userAccess" is left in place but no longer read by the app.

-- CreateEnum
CREATE TYPE "householdRole" AS ENUM ('OWNER', 'ADMIN', 'MEMBER', 'VIEWER');

-- CreateEnum (declaration order is the level order: max() relies on it)
CREATE TYPE "accessLevel" AS ENUM ('VIEW', 'CONTROL', 'MANAGE');

-- CreateTable
CREATE TABLE "household" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "household_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "householdMember" (
    "id" SERIAL NOT NULL,
    "householdId" INTEGER NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "householdRole" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "householdMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resourceGrant" (
    "id" SERIAL NOT NULL,
    "accessId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "level" "accessLevel" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resourceGrant_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "householdMember_householdId_userId_key" ON "householdMember"("householdId", "userId");
CREATE INDEX "householdMember_userId_idx" ON "householdMember"("userId");
CREATE UNIQUE INDEX "resourceGrant_accessId_userId_key" ON "resourceGrant"("accessId", "userId");
CREATE INDEX "resourceGrant_userId_idx" ON "resourceGrant"("userId");

-- AddForeignKey
ALTER TABLE "householdMember" ADD CONSTRAINT "householdMember_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "household"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "householdMember" ADD CONSTRAINT "householdMember_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resourceGrant" ADD CONSTRAINT "resourceGrant_accessId_fkey" FOREIGN KEY ("accessId") REFERENCES "serviceAccess"("accessId") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "resourceGrant" ADD CONSTRAINT "resourceGrant_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable: every data source belongs to exactly one household.
ALTER TABLE "serviceAccess" ADD COLUMN "householdId" INTEGER,
ADD COLUMN "restricted" BOOLEAN NOT NULL DEFAULT false;

-- Data: one household owns every existing data source. Its owner is added
-- afterwards with prisma/scripts_manual/household_owner.sql.
INSERT INTO "household" ("name", "updatedAt")
SELECT 'Koti', CURRENT_TIMESTAMP
WHERE EXISTS (SELECT 1 FROM "serviceAccess");

UPDATE "serviceAccess" SET "householdId" = (SELECT min("id") FROM "household");

ALTER TABLE "serviceAccess" ALTER COLUMN "householdId" SET NOT NULL;
CREATE INDEX "serviceAccess_householdId_idx" ON "serviceAccess"("householdId");
ALTER TABLE "serviceAccess" ADD CONSTRAINT "serviceAccess_householdId_fkey" FOREIGN KEY ("householdId") REFERENCES "household"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Data: today's grants become resource grants, so nobody gains or loses
-- access. The access type comes from the data source, not from the old row.
-- Metering points get MANAGE: anyone with access could already edit, share
-- and delete them.
INSERT INTO "resourceGrant" ("accessId", "userId", "level", "updatedAt")
SELECT DISTINCT
  ua."accessId",
  ua."userId",
  (CASE WHEN sa."type" = 'METERING_POINT' THEN 'MANAGE' ELSE 'CONTROL' END)::"accessLevel",
  CURRENT_TIMESTAMP
FROM "userAccess" ua
JOIN "serviceAccess" sa ON sa."accessId" = ua."accessId";

-- CreateView: the single implementation of the access rules (ADR-0001).
-- A member gets their role's level on every data source of their household,
-- except restricted ones (unless OWNER/ADMIN). Resource grants add access.
CREATE VIEW "user_effective_access" AS
SELECT
  x."userId",
  sa."accessId",
  sa."type",
  sa."householdId",
  max(x."level") AS "level"
FROM (
  SELECT
    m."userId",
    s."accessId",
    (CASE m."role"
      WHEN 'VIEWER' THEN 'VIEW'
      WHEN 'MEMBER' THEN 'CONTROL'
      ELSE 'MANAGE'
    END)::"accessLevel" AS "level"
  FROM "householdMember" m
  JOIN "serviceAccess" s ON s."householdId" = m."householdId"
  WHERE NOT s."restricted" OR m."role" IN ('OWNER', 'ADMIN')
  UNION ALL
  SELECT g."userId", g."accessId", g."level"
  FROM "resourceGrant" g
) x
JOIN "serviceAccess" sa ON sa."accessId" = x."accessId"
GROUP BY x."userId", sa."accessId", sa."type", sa."householdId";
