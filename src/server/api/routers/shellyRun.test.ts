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
