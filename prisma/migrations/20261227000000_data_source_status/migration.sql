-- Notify instance admins when a data source stops delivering data (#60).
ALTER TYPE "notificationEventType" ADD VALUE IF NOT EXISTS 'DATA_SOURCE_STALE';

-- One row per watched data source, written by energyapp's check: the newest
-- data seen, since when it has been stale (null = fine), and when the admins
-- were last told (first notice, then daily reminders).
CREATE TABLE "dataSourceStatus" (
    "source" TEXT NOT NULL,
    "lastDataAt" TIMESTAMP(3),
    "staleSince" TIMESTAMP(3),
    "notifiedAt" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "dataSourceStatus_pkey" PRIMARY KEY ("source")
);
