-- Ruuvi sensor alerts (#63): each user's own rules per sensor, with the
-- alert state kept on the rule. energyapp's WS process checks them every minute.

ALTER TYPE "notificationEventType" ADD VALUE 'RUUVI_ALERT_STARTED';
ALTER TYPE "notificationEventType" ADD VALUE 'RUUVI_ALERT_ENDED';
ALTER TYPE "notificationEventType" ADD VALUE 'RUUVI_OFFLINE';
ALTER TYPE "notificationEventType" ADD VALUE 'RUUVI_ONLINE';
ALTER TYPE "notificationEventType" ADD VALUE 'RUUVI_BATTERY_LOW';

-- An event for one user only (the Ruuvi alerts); NULL = recipients from preferences.
ALTER TABLE "notificationEvent" ADD COLUMN "userId" TEXT;
ALTER TABLE "notificationEvent"
  ADD CONSTRAINT "notificationEvent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TYPE "ruuviAlertMetric" AS ENUM ('OFFLINE', 'BATTERY', 'TEMPERATURE', 'HUMIDITY', 'CO2', 'PM25');

CREATE TABLE "ruuviAlertRule" (
  "id"               SERIAL PRIMARY KEY,
  "userId"           TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  -- The sensor: serviceAccess.accessId of a RUUVI source (its MAC).
  "accessId"         TEXT NOT NULL,
  "metric"           "ruuviAlertMetric" NOT NULL,
  "enabled"          BOOLEAN NOT NULL DEFAULT true,
  "lowLimit"         DOUBLE PRECISION,
  "highLimit"        DOUBLE PRECISION,
  "offlineMinutes"   INTEGER,
  "description"      TEXT,
  "ignoreQuietHours" BOOLEAN NOT NULL DEFAULT false,
  -- No pushes until then; the state is still kept. 9999-12-31 = until turned back on.
  "mutedUntil"       TIMESTAMPTZ(6),
  -- The active alert: since when, which side ('low', 'high', 'offline', 'battery'),
  -- the value that started it, and for offline the last reading's time.
  "activeSince"      TIMESTAMPTZ(6),
  "activeSide"       TEXT,
  "activeValue"      DOUBLE PRECISION,
  "lastSeenAt"       TIMESTAMPTZ(6),
  "createdAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt"        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ruuviAlertRule_limits_check" CHECK ("lowLimit" IS NULL OR "highLimit" IS NULL OR "lowLimit" < "highLimit"),
  CONSTRAINT "ruuviAlertRule_offline_check" CHECK ("offlineMinutes" IS NULL OR "offlineMinutes" BETWEEN 5 AND 1440)
);

CREATE UNIQUE INDEX "ruuviAlertRule_userId_accessId_metric_key" ON "ruuviAlertRule"("userId", "accessId", "metric");
CREATE INDEX "ruuviAlertRule_accessId_idx" ON "ruuviAlertRule"("accessId");
