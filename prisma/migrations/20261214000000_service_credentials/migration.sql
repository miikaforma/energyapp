-- One stored login per cloud account (ADR-0001, #43). Data sources point to
-- it with "serviceAccess"."credentialId", so a password is stored and changed
-- in one place. password and token are encrypted by the app ("v1:..."); rows
-- copied here are still plaintext and get encrypted on first use.

CREATE TABLE "serviceCredential" (
    "id" SERIAL NOT NULL,
    "householdId" INTEGER NOT NULL,
    "type" "accessType" NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT,
    "token" TEXT,
    "tokenExpiresAt" TIMESTAMP(3),
    "loginError" TEXT,
    "loginErrorAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "serviceCredential_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "serviceCredential_householdId_type_email_key" ON "serviceCredential"("householdId", "type", "email");

ALTER TABLE "serviceCredential" ADD CONSTRAINT "serviceCredential_householdId_fkey"
    FOREIGN KEY ("householdId") REFERENCES "household"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "serviceAccess" ADD COLUMN "credentialId" INTEGER;
CREATE INDEX "serviceAccess_credentialId_idx" ON "serviceAccess"("credentialId");
ALTER TABLE "serviceAccess" ADD CONSTRAINT "serviceAccess_credentialId_fkey"
    FOREIGN KEY ("credentialId") REFERENCES "serviceCredential"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Existing MELCloud devices: one credential per (household, email). The
-- freshest cached token wins. The old columns on "serviceAccess" stay until a
-- later migration; the app clears them when it encrypts the credential.
INSERT INTO "serviceCredential" ("householdId", "type", "email", "password", "token", "tokenExpiresAt", "updatedAt")
SELECT DISTINCT ON ("householdId", "email")
    "householdId", 'MELCLOUD', "email", "password", "token", "tokenExpiresAt", CURRENT_TIMESTAMP
FROM "serviceAccess"
WHERE "type" = 'MELCLOUD' AND "email" IS NOT NULL AND "password" IS NOT NULL
ORDER BY "householdId", "email", "tokenExpiresAt" DESC NULLS LAST;

UPDATE "serviceAccess" sa
SET "credentialId" = c."id"
FROM "serviceCredential" c
WHERE sa."type" = 'MELCLOUD' AND c."type" = 'MELCLOUD'
  AND c."householdId" = sa."householdId" AND c."email" = sa."email";
