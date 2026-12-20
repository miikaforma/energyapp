import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@energyapp/generated/client";

// Checks the data steps of the notifications migration (#54) against
// scripts/test-db-seed.sql. Runs via `node scripts/test-db.mjs`, before other
// tests truncate the data.
const url = process.env.TEST_DATABASE_URL;

describe("notifications migration", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let db: PrismaClient;
  before(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });
  after(async () => {
    await db.$disconnect();
  });

  test("enabled Shelly preferences and spot prices become per-user preferences", async () => {
    const rows = await db.notificationPreference.findMany({ orderBy: [{ userId: "asc" }, { type: "asc" }, { target: "asc" }] });
    assert.deepEqual(
      rows.map((row) => `${row.userId} ${row.type} ${row.target}`),
      [
        "family SHELLY_ONLINE device:shelly-1",
        "owner SHELLY_RUN_STARTED device:shelly-2",
        "owner SHELLY_RUN_STARTED group:group_1",
        "owner SHELLY_RUN_ENDED device:shelly-2",
        "owner SPOT_PRICES_PUBLISHED ",
      ],
    );
  });

  test("power thresholds and offline delays become device settings (#55)", async () => {
    const settings = await db.shellyDeviceSettings.findMany();
    assert.deepEqual(settings.map(({ deviceId, powerThresholdW, offlineDelaySeconds }) => ({ deviceId, powerThresholdW, offlineDelaySeconds })), [
      { deviceId: "shelly-2", powerThresholdW: 50, offlineDelaySeconds: null },
    ]);
  });

    test("quiet hours are kept once per user", async () => {
    const settings = await db.notificationSettings.findMany();
    assert.deepEqual(settings.map(({ userId, quietHoursStart, quietHoursEnd }) => ({ userId, quietHoursStart, quietHoursEnd })), [
      { userId: "owner", quietHoursStart: "22:00", quietHoursEnd: "07:00" },
    ]);
  });
});
