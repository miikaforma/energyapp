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

INSERT INTO "userAccess" ("accessId", "type", "userId", "updatedAt") VALUES
  ('shelly-1', 'SHELLY', 'owner', CURRENT_TIMESTAMP),
  ('shelly-2', 'SHELLY', 'owner', CURRENT_TIMESTAMP),
  ('ean-1', 'METERING_POINT', 'owner', CURRENT_TIMESTAMP),
  ('shelly-1', 'SHELLY', 'family', CURRENT_TIMESTAMP),
  ('shelly-1', 'SHELLY', 'family', CURRENT_TIMESTAMP),
  ('ean-1', 'METERING_POINT', 'family', CURRENT_TIMESTAMP),
  ('shelly-2', 'SHELLY', 'friend', CURRENT_TIMESTAMP);
