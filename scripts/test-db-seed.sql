-- Old-model data (Keycloak-synced "userAccess"), loaded by scripts/test-db.mjs
-- just before the households migration so that its data steps are tested.
-- Checked by src/server/householdsMigration.test.ts.
INSERT INTO "user" ("id", "email") VALUES
  ('owner', 'owner@test'),
  ('family', 'family@test'),
  ('friend', 'friend@test');

INSERT INTO "serviceAccess" ("accessId", "accessName", "type", "updatedAt") VALUES
  ('shelly-1', 'Sauna', 'SHELLY', CURRENT_TIMESTAMP),
  ('shelly-2', 'Varaaja', 'SHELLY', CURRENT_TIMESTAMP),
  ('ean-1', 'Koti', 'METERING_POINT', CURRENT_TIMESTAMP),
  ('unused', 'Nobody has this', 'RUUVI', CURRENT_TIMESTAMP);

-- MELCloud devices with per-device copies of the login (pre-#43), checked by
-- src/server/serviceCredentialsMigration.test.ts: 1001 and 1002 share an
-- account, and 1001 has the freshest cached token.
INSERT INTO "serviceAccess" ("accessId", "accessName", "type", "email", "password", "token", "tokenExpiresAt", "updatedAt") VALUES
  ('1001', 'Olohuone', 'MELCLOUD', 'heat@test', 'secret-1', 'token-new', '2099-01-01', CURRENT_TIMESTAMP),
  ('1002', 'Makuuhuone', 'MELCLOUD', 'heat@test', 'secret-1', 'token-old', '2020-01-01', CURRENT_TIMESTAMP),
  ('1003', 'Mökki', 'MELCLOUD', 'cabin@test', 'secret-2', NULL, NULL, CURRENT_TIMESTAMP);

INSERT INTO "userAccess" ("accessId", "type", "userId", "updatedAt") VALUES
  ('shelly-1', 'SHELLY', 'owner', CURRENT_TIMESTAMP),
  ('shelly-2', 'SHELLY', 'owner', CURRENT_TIMESTAMP),
  ('ean-1', 'METERING_POINT', 'owner', CURRENT_TIMESTAMP),
  ('shelly-1', 'SHELLY', 'family', CURRENT_TIMESTAMP),
  ('shelly-1', 'SHELLY', 'family', CURRENT_TIMESTAMP),
  ('ean-1', 'METERING_POINT', 'family', CURRENT_TIMESTAMP),
  ('shelly-2', 'SHELLY', 'friend', CURRENT_TIMESTAMP);

-- Metering points from before Datahub accounts (#49), linked by
-- prisma/scripts_manual/datahub_account.sql and checked by
-- src/server/datahubAccountScript.test.ts.
INSERT INTO "meteringPoint" ("metering_point_ean", "type", "updatedAt") VALUES
  ('ean-1', 'AG01', CURRENT_TIMESTAMP);

-- Old Shelly notification preferences and push subscriptions (pre-#54), moved
-- by the notifications migration and checked by
-- src/server/notificationsMigration.test.ts.
INSERT INTO user_shelly_notification_preference (user_id, scope_type, device_id, group_key, event_type, enabled, power_threshold_w, quiet_hours_enabled, quiet_hours_start, quiet_hours_end) VALUES
  ('owner', 'DEVICE', 'shelly-2', NULL, 'DEVICE_POWER_STARTED', TRUE, 50, TRUE, '22:00', '07:00'),
  ('owner', 'DEVICE', 'shelly-2', NULL, 'DEVICE_POWER_STOPPED', TRUE, NULL, FALSE, NULL, NULL),
  ('owner', 'DEVICE', 'shelly-2', NULL, 'DEVICE_OFFLINE', FALSE, NULL, FALSE, NULL, NULL),
  ('owner', 'GROUP', NULL, 'group_1', 'GROUP_POWER_STARTED', TRUE, NULL, FALSE, NULL, NULL),
  ('family', 'DEVICE', 'shelly-1', NULL, 'DEVICE_ONLINE', TRUE, NULL, FALSE, NULL, NULL);

INSERT INTO "userPushSubscription" ("endpoint", "p256dh", "auth", "spotPrices", "updatedAt", "userId") VALUES
  ('https://push.test/owner-phone', 'k', 'a', TRUE, CURRENT_TIMESTAMP, 'owner'),
  ('https://push.test/owner-laptop', 'k', 'a', TRUE, CURRENT_TIMESTAMP, 'owner'),
  ('https://push.test/family', 'k', 'a', FALSE, CURRENT_TIMESTAMP, 'family');
