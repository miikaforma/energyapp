-- One notification system (#54, part of #44). Programs (ShellyLogger,
-- DayAheadPrices, energyapp's own jobs) insert facts into "notificationEvent";
-- energyapp's WebSocket process writes the texts, picks the recipients through
-- "user_effective_access" and sends the web pushes.

-- CreateEnum
CREATE TYPE "notificationEventType" AS ENUM (
  'SHELLY_RUN_STARTED',
  'SHELLY_RUN_ENDED',
  'SHELLY_OFFLINE',
  'SHELLY_ONLINE',
  'SPOT_PRICES_PUBLISHED',
  'DATAHUB_LOGIN_REQUIRED'
);

-- CreateTable: what happened. "data" holds the facts (times, power, prices);
-- "tag" groups pushes that replace each other on the phone (e.g. one Shelly run).
CREATE TABLE "notificationEvent" (
  "id" BIGSERIAL NOT NULL,
  "type" "notificationEventType" NOT NULL,
  "deviceId" TEXT,
  "groupKey" TEXT,
  "datahubAccountId" INTEGER,
  "tag" TEXT,
  "data" JSONB NOT NULL DEFAULT '{}',
  "occurredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "processedAt" TIMESTAMPTZ(6),

  CONSTRAINT "notificationEvent_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "notificationEvent_pending_idx" ON "notificationEvent" ("id") WHERE "processedAt" IS NULL;

-- Wake the sender as soon as an event is inserted (it also polls as a backup).
CREATE FUNCTION "notify_notification_event"() RETURNS trigger AS $$
BEGIN
  PERFORM pg_notify('notification_event', NEW."id"::text);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "notificationEvent_notify"
  AFTER INSERT ON "notificationEvent"
  FOR EACH ROW EXECUTE FUNCTION "notify_notification_event"();

-- CreateTable: which events a user wants. "target" is '' for events without a
-- target (spot prices, Datahub login), 'device:<accessId>' or 'group:<groupKey>'.
CREATE TABLE "notificationPreference" (
  "id" SERIAL NOT NULL,
  "userId" TEXT NOT NULL,
  "type" "notificationEventType" NOT NULL,
  "target" TEXT NOT NULL DEFAULT '',
  "enabled" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "notificationPreference_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "notificationPreference_userId_type_target_key" ON "notificationPreference" ("userId", "type", "target");
ALTER TABLE "notificationPreference" ADD CONSTRAINT "notificationPreference_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: a user's quiet hours ("HH:MM" in Helsinki time), for all notifications.
CREATE TABLE "notificationSettings" (
  "userId" TEXT NOT NULL,
  "quietHoursStart" TEXT,
  "quietHoursEnd" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "notificationSettings_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "notificationSettings" ADD CONSTRAINT "notificationSettings_userId_fkey"
  FOREIGN KEY ("userId") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: each event is sent to each push endpoint at most once.
CREATE TABLE "notificationDelivery" (
  "id" BIGSERIAL NOT NULL,
  "eventId" BIGINT NOT NULL,
  "userId" TEXT NOT NULL,
  "endpoint" TEXT NOT NULL,
  "sentAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "notificationDelivery_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "notificationDelivery_eventId_endpoint_key" ON "notificationDelivery" ("eventId", "endpoint");
ALTER TABLE "notificationDelivery" ADD CONSTRAINT "notificationDelivery_eventId_fkey"
  FOREIGN KEY ("eventId") REFERENCES "notificationEvent"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Data: move the Shelly preferences. Thresholds, offline delays and cooldowns
-- are not moved: thresholds and offline delays become device settings (#55).
INSERT INTO "notificationPreference" ("userId", "type", "target")
SELECT DISTINCT
  p.user_id,
  (CASE p.event_type::text
    WHEN 'DEVICE_POWER_STARTED' THEN 'SHELLY_RUN_STARTED'
    WHEN 'GROUP_POWER_STARTED' THEN 'SHELLY_RUN_STARTED'
    WHEN 'DEVICE_POWER_STOPPED' THEN 'SHELLY_RUN_ENDED'
    WHEN 'GROUP_POWER_STOPPED' THEN 'SHELLY_RUN_ENDED'
    WHEN 'DEVICE_OFFLINE' THEN 'SHELLY_OFFLINE'
    WHEN 'DEVICE_ONLINE' THEN 'SHELLY_ONLINE'
  END)::"notificationEventType",
  (CASE p.scope_type::text WHEN 'GROUP' THEN 'group:' || p.group_key ELSE 'device:' || p.device_id END)
FROM user_shelly_notification_preference p
WHERE p.enabled
  AND (p.scope_type::text = 'GROUP' AND p.group_key IS NOT NULL OR p.scope_type::text = 'DEVICE' AND p.device_id IS NOT NULL)
ON CONFLICT DO NOTHING;

-- Data: quiet hours were per preference; keep the first enabled ones per user.
INSERT INTO "notificationSettings" ("userId", "quietHoursStart", "quietHoursEnd")
SELECT DISTINCT ON (p.user_id)
  p.user_id, to_char(p.quiet_hours_start, 'HH24:MI'), to_char(p.quiet_hours_end, 'HH24:MI')
FROM user_shelly_notification_preference p
WHERE p.enabled AND p.quiet_hours_enabled
  AND p.quiet_hours_start IS NOT NULL AND p.quiet_hours_end IS NOT NULL
ORDER BY p.user_id, p.id;

-- Data: spot prices were on per push subscription; now per user.
INSERT INTO "notificationPreference" ("userId", "type")
SELECT DISTINCT s."userId", 'SPOT_PRICES_PUBLISHED'::"notificationEventType"
FROM "userPushSubscription" s
WHERE s."spotPrices"
ON CONFLICT DO NOTHING;
