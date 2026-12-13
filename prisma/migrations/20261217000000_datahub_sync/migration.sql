-- Automatic Datahub fetch per household (#51). A household without a row
-- uses the default schedule (every 6 hours); the row also holds the status.

CREATE TYPE "datahubSyncMode" AS ENUM ('OFF', 'INTERVAL', 'TIMES');

CREATE TABLE "householdDatahubSync" (
    "householdId" INTEGER NOT NULL,
    "mode" "datahubSyncMode" NOT NULL DEFAULT 'INTERVAL',
    "intervalHours" INTEGER NOT NULL DEFAULT 6,
    "times" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "lastRunAt" TIMESTAMP(3),
    "lastSuccessAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "householdDatahubSync_pkey" PRIMARY KEY ("householdId")
);

ALTER TABLE "householdDatahubSync" ADD CONSTRAINT "householdDatahubSync_householdId_fkey"
    FOREIGN KEY ("householdId") REFERENCES "household"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Set when an account's logger answers 401; cleared on the next success.
ALTER TABLE "datahubAccount" ADD COLUMN "loginRequiredAt" TIMESTAMP(3);
