import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("Shelly run history and device settings (#56)", { skip: url ? false : "TEST_DATABASE_URL not set" }, async () => {
  const { appRouter } = await import("@energyapp/server/api/root");
  const { db } = await import("@energyapp/server/db");
  const { setKeycloakStatusSourceForTests } = await import("@energyapp/server/userStatus");

  const call = (id: string) =>
    appRouter.createCaller({
      db,
      headers: new Headers(),
      session: { user: { id, email: `${id}@test` }, expires: "2099-01-01" },
    } as never);
  const rejects = (promise: Promise<unknown>, code: string) =>
    assert.rejects(promise, (error: { code?: string }) => error.code === code);

  const t = (hhmm: string) => new Date(`2026-12-20T${hhmm}:00Z`);
  const day = { from: t("00:00"), to: new Date("2026-12-21T00:00:00Z") };

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      `TRUNCATE shelly_run, "shellyDeviceSettings", "shellyGroup", "resourceGrant", "householdMember", "serviceAccess",
        "household", "session", "account", "user" RESTART IDENTITY CASCADE`,
    );
    setKeycloakStatusSourceForTests(async () => ({ state: "active", roles: [] }));
    for (const id of ["owner", "viewer", "outsider"]) {
      await db.user.create({ data: { id, email: `${id}@test` } });
      await db.account.create({ data: { userId: id, type: "oauth", provider: "keycloak", providerAccountId: `kc-${id}` } });
    }
    const home = await db.household.create({
      data: { name: "Koti", members: { create: [{ userId: "owner", role: "OWNER" }, { userId: "viewer", role: "VIEWER" }] } },
    });
    for (const accessId of ["heater-1", "heater-2"]) {
      await db.serviceAccess.create({ data: { accessId, accessName: accessId, type: "SHELLY", householdId: home.id } });
    }
    await db.shellyGroup.create({
      data: { groupKey: "heater", name: "Lämminvesivaraaja", userId: "owner", devices: { connect: [{ accessId: "heater-1" }, { accessId: "heater-2" }] } },
    });
    await db.shellyRun.createMany({
      data: [
        { deviceId: "heater-1", startedAt: t("01:00"), endedAt: t("02:12"), energyWh: 1720, peakPowerW: 1450 },
        { deviceId: "heater-1", startedAt: t("23:30"), endedAt: null },                       // still running
        { deviceId: "heater-1", startedAt: new Date("2026-12-19T10:00:00Z"), endedAt: new Date("2026-12-19T11:00:00Z") }, // the day before
        { deviceId: "heater-2", startedAt: t("01:00"), endedAt: t("02:00") },
        { groupKey: "heater", startedAt: t("01:00"), endedAt: t("02:12"), energyWh: 3440 },
      ],
    });
  });
  after(async () => {
    await db.$disconnect();
  });

  test("consumption views read the hourly aggregates and match the minute rows (#59)", async () => {
    await db.$executeRawUnsafe(`TRUNCATE shelly_historical_data, shelly_historical_consumption_data`);
    // heater-1 draws 1440 W from 23:00 to 01:00 Helsinki time (21:00–23:00 UTC), 24 Wh a minute;
    // heater-2 the same at 22:00–23:00 UTC. The day boundary is at 22:00 UTC.
    await db.$executeRawUnsafe(`
      INSERT INTO shelly_historical_data (time, device_id, apower, voltage)
      SELECT t, d, 1440, 230 FROM generate_series('2026-12-19T21:00Z'::timestamptz, '2026-12-19T22:59Z', '1 minute') t, (VALUES ('heater-1')) v(d)
      UNION ALL SELECT t, 'heater-2', 1440, 232 FROM generate_series('2026-12-19T22:00Z'::timestamptz, '2026-12-19T22:59Z', '1 minute') t`);
    await db.$executeRawUnsafe(`
      INSERT INTO shelly_historical_consumption_data (time, device_id, energy_mw)
      SELECT time, device_id, 24000 FROM shelly_historical_data`);
    const get = (timePeriod: string, viewType: string, id: string, from: string, to: string) =>
      call("owner").shelly.get({ timePeriod: timePeriod as never, viewType: viewType as never, id, startTime: from as never, endTime: to as never });
    const rows = (r: Awaited<ReturnType<typeof get>>) =>
      r.consumptions.map((c) => [new Date(c.time as unknown as string).toISOString(), c.device_id, Number(c.consumption), Number(c.avg_apower)]);

    // Days in Helsinki time: the 19th has heater-1's first hour, the 20th its second.
    const days = await get("P1D", "DEVICE", "heater-1", "2026-12-18T22:00:00Z", "2026-12-20T21:59:59Z");
    assert.deepEqual(rows(days), [
      ["2026-12-19T22:00:00.000Z", "heater-1", 1_440_000, 1440],
      ["2026-12-18T22:00:00.000Z", "heater-1", 1_440_000, 1440],
    ]);
    // Hours: same as before, from the aggregates.
    const hours = await get("PT1H", "DEVICE", "heater-1", "2026-12-19T22:00:00Z", "2026-12-20T21:59:59Z");
    assert.deepEqual(rows(hours), [["2026-12-19T22:00:00.000Z", "heater-1", 1_440_000, 1440]]);
    // 15 minutes still read the minute rows.
    const quarters = await get("PT15M", "DEVICE", "heater-1", "2026-12-19T22:00:00Z", "2026-12-20T21:59:59Z");
    assert.equal(quarters.consumptions.length, 4);
    assert.equal(Number(quarters.consumptions[0]!.consumption), 360_000);
    // A group sums its devices' consumption and averages their measurements.
    const group = await get("P1M", "GROUP", "heater", "2026-11-30T22:00:00Z", "2026-12-31T21:59:59Z");
    assert.deepEqual(rows(group), [["2026-11-30T22:00:00.000Z", "heater", 4_320_000, 1440]]);
    assert.equal(Number(group.consumptions[0]!.avg_voltage), 230.7); // 120 samples at 230 V, 60 at 232 V
  });

  test("a device's runs in the range, newest first, with an open run", async () => {
    const { runs, truncated } = await call("viewer").shellyRun.getRuns({ target: "DEVICE", id: "heater-1", ...day });
    assert.equal(truncated, false);
    assert.deepEqual(runs.map((run) => [run.startedAt.toISOString(), run.durationMs, run.energyWh]), [
      [t("23:30").toISOString(), null, null],
      [t("01:00").toISOString(), 72 * 60_000, 1720],
    ]);
  });

  test("a group's runs only for its owner, and only someone who can see the device gets its runs", async () => {
    const { runs } = await call("owner").shellyRun.getRuns({ target: "GROUP", id: "heater", ...day });
    assert.deepEqual(runs.map((run) => run.energyWh), [3440]);
    await rejects(call("viewer").shellyRun.getRuns({ target: "GROUP", id: "heater", ...day }), "NOT_FOUND");
    await rejects(call("outsider").shellyRun.getRuns({ target: "DEVICE", id: "heater-1", ...day }), "FORBIDDEN");
  });

  test("household OWNER changes the device settings; a VIEWER only sees them", async () => {
    const viewer = await call("viewer").shellyRun.getDeviceSettings({ deviceId: "heater-1" });
    assert.deepEqual(viewer, { powerThresholdW: null, offlineDelaySeconds: null, canManage: false });
    await rejects(
      call("viewer").shellyRun.setDeviceSettings({ deviceId: "heater-1", powerThresholdW: 100, offlineDelaySeconds: null }),
      "FORBIDDEN",
    );

    await call("owner").shellyRun.setDeviceSettings({ deviceId: "heater-1", powerThresholdW: 100, offlineDelaySeconds: 600 });
    assert.deepEqual(await call("owner").shellyRun.getDeviceSettings({ deviceId: "heater-1" }), {
      powerThresholdW: 100,
      offlineDelaySeconds: 600,
      canManage: true,
    });

    // Clearing goes back to the logger's default.
    await call("owner").shellyRun.setDeviceSettings({ deviceId: "heater-1", powerThresholdW: null, offlineDelaySeconds: null });
    assert.equal((await db.shellyDeviceSettings.findUnique({ where: { deviceId: "heater-1" } }))?.powerThresholdW, null);
    await rejects(call("outsider").shellyRun.getDeviceSettings({ deviceId: "heater-1" }), "FORBIDDEN");
  });
});
