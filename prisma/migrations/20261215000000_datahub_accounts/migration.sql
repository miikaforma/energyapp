-- Datahub accounts (#49). A Datahub session belongs to one person, so each
-- account is its own FingridDatahubLogger instance with its own URL. Metering
-- points without an account are not fetched. Existing points are linked by
-- prisma/scripts_manual/datahub_account.sql during the rollout.

CREATE TABLE "datahubAccount" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "endpoint" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "datahubAccount_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "datahubAccount_name_key" ON "datahubAccount"("name");

ALTER TABLE "meteringPoint" ADD COLUMN "datahubAccountId" INTEGER;
CREATE INDEX "meteringPoint_datahubAccountId_idx" ON "meteringPoint"("datahubAccountId");
ALTER TABLE "meteringPoint" ADD CONSTRAINT "meteringPoint_datahubAccountId_fkey"
    FOREIGN KEY ("datahubAccountId") REFERENCES "datahubAccount"("id") ON DELETE SET NULL ON UPDATE CASCADE;
