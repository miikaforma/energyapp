import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("Ruuvi alerts", { skip: url ? false : "TEST_DATABASE_URL not set" }, async () => {
  const { appRouter } = await import("@energyapp/server/api/root");
  const { db } = await import("@energyapp/server/db");
  const { checkRuuviAlerts } = await import("@energyapp/server/ruuviAlerts/check");
  const { processPendingEvents } = await import("@energyapp/server/notifications/sender");
  type SendPush = NonNullable<Parameters<typeof processPendingEvents>[1]>["send"];

  const call = (id: string) =>
    appRouter.createCaller({
      db,
      headers: new Headers(),
      session: { user: { id, email: `${id}@test` }, expires: "2099-01-01" },
    } as never);
  const rejects = (promise: Promise<unknown>, code: string) =>
    assert.rejects(promise, (error: { code?: string }) => error.code === code);

  let sent: { endpoint: string; title: string; body: string }[] = [];
  const send: SendPush = async (target, message) => {
    sent.push({ endpoint: target.endpoint, title: message.title, body: message.body });
    return "sent";
  };
  const MINUTE = 60_000;
  // 03:00 in Helsinki: inside the quiet hours set below.
  const now = new Date("2026-12-26T01:00:00Z");

  /** One reading every 30 s from `fromMinutesAgo` to `toMinutesAgo` before `base`. */
  const readings = async (
    mac: string,
    fromMinutesAgo: number,
    toMinutesAgo: number,
    values: { temperature?: number; battery_voltage?: number },
    base = now,
  ) => {
    const rows: string[] = [];
    for (let seconds = fromMinutesAgo * 60; seconds >= toMinutesAgo * 60; seconds -= 30) {
      const time = new Date(base.getTime() - seconds * 1000).toISOString();
      rows.push(`('${time}', '${mac}', ${values.temperature ?? "NULL"}, ${values.battery_voltage ?? "NULL"})`);
    }
    await db.$executeRawUnsafe(`INSERT INTO ruuvi_measurements ("time", mac, temperature, battery_voltage) VALUES ${rows.join(",")}`);
  };

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      `TRUNCATE "ruuviAlertRule", "notificationEvent", "notificationSettings", "userPushSubscription", ruuvi_measurements,
        "resourceGrant", "householdMember", "serviceAccess", "household", "session", "account", "user" RESTART IDENTITY CASCADE`,
    );
    sent = [];
    for (const id of ["owner", "viewer", "outsider"]) {
      await db.user.create({ data: { id, email: `${id}@test` } });
      await db.userPushSubscription.create({ data: { endpoint: `https://push.test/${id}`, p256dh: "k", auth: "a", spotPrices: false, userId: id } });
      await db.notificationSettings.create({ data: { userId: id, quietHoursStart: "22:00", quietHoursEnd: "07:00" } });
    }
    const home = await db.household.create({
      data: { name: "Koti", members: { create: [{ userId: "owner", role: "OWNER" }, { userId: "viewer", role: "VIEWER" }] } },
    });
    for (const [accessId, accessName] of [["AA", "Varasto"], ["BB", "Sauna"], ["CC", "Olohuone"]] as const) {
      await db.serviceAccess.create({ data: { accessId, accessName, type: "RUUVI", householdId: home.id } });
    }
  });
  after(async () => {
    await db.$disconnect();
  });

  const save = (userId: string, input: Partial<Parameters<ReturnType<typeof call>["ruuviAlert"]["save"]>[0]> & { accessId: string; metric: "OFFLINE" | "BATTERY" | "TEMPERATURE" }) =>
    call(userId).ruuviAlert.save({
      enabled: true,
      lowLimit: null,
      highLimit: null,
      offlineMinutes: null,
      description: null,
      ignoreQuietHours: false,
      ...input,
    });

  test("rules are per user, need VIEW access and valid limits", async () => {
    await rejects(save("outsider", { accessId: "AA", metric: "TEMPERATURE", lowLimit: 5 }), "FORBIDDEN");
    await rejects(save("viewer", { accessId: "AA", metric: "TEMPERATURE" }), "BAD_REQUEST");
    await rejects(save("viewer", { accessId: "AA", metric: "TEMPERATURE", lowLimit: 10, highLimit: 5 }), "BAD_REQUEST");
    await rejects(save("viewer", { accessId: "AA", metric: "OFFLINE", offlineMinutes: 2 }), "BAD_REQUEST");
    await save("viewer", { accessId: "AA", metric: "TEMPERATURE", lowLimit: 5 });
    await save("owner", { accessId: "AA", metric: "TEMPERATURE", lowLimit: 0 });
    const mine = await call("viewer").ruuviAlert.mine();
    assert.deepEqual(mine.map((rule) => [rule.sensorName, rule.lowLimit]), [["Varasto", 5]]);
    const battery = await save("viewer", { accessId: "AA", metric: "BATTERY", ignoreQuietHours: true, lowLimit: 1 });
    assert.deepEqual([battery.lowLimit, battery.ignoreQuietHours], [null, false]);
  });

  test("a limit alert starts and ends for its user only, quiet hours unless overridden", async () => {
    await save("viewer", { accessId: "AA", metric: "TEMPERATURE", lowLimit: 5, description: "Tarkista lämmitin" });
    await save("owner", { accessId: "AA", metric: "TEMPERATURE", lowLimit: 5, ignoreQuietHours: true });
    await readings("AA", 8, 0, { temperature: 4.2 });

    const result = await checkRuuviAlerts(db, now);
    assert.deepEqual([result.started, result.events], [2, 2]);
    await processPendingEvents(db, { send, now: () => now });
    // The viewer is in quiet hours; the owner's rule alerts anyway.
    assert.deepEqual(sent, [{ endpoint: "https://push.test/owner", title: "Varasto", body: "Lämpötila alle 5,0 °C: 4,2 °C." }]);
    assert.equal((await call("owner").ruuviAlert.active())[0]?.side, "low");

    // Already active: no new events.
    assert.equal((await checkRuuviAlerts(db, now)).events, 0);

    // Back over 5.5 °C for eight minutes, later.
    const later = new Date(now.getTime() + 30 * MINUTE);
    await readings("AA", 8, 0, { temperature: 6.1 }, later);
    sent = [];
    const ended = await checkRuuviAlerts(db, later);
    assert.equal(ended.ended, 2);
    await processPendingEvents(db, { send, now: () => later });
    assert.equal(sent.length, 1);
    assert.match(sent[0]!.body, /^Lämpötila taas yli 5,0 °C \(6,\d °C\), oli alle/);
  });

  test("muted rules keep their state without pushes; changing a rule ends the alert silently", async () => {
    const rule = await save("owner", { accessId: "AA", metric: "TEMPERATURE", lowLimit: 5, ignoreQuietHours: true });
    await call("owner").ruuviAlert.mute({ id: rule.id, duration: "forever" });
    await readings("AA", 8, 0, { temperature: 4.2 });
    assert.deepEqual([(await checkRuuviAlerts(db, now)).started, (await db.notificationEvent.count())], [1, 0]);
    assert.equal((await call("owner").ruuviAlert.active())[0]?.muted, true);

    await save("owner", { accessId: "AA", metric: "TEMPERATURE", lowLimit: 3, ignoreQuietHours: true });
    assert.deepEqual(await call("owner").ruuviAlert.active(), []);
  });

  test("several sensors going offline in one check make one push", async () => {
    for (const accessId of ["AA", "BB", "CC"]) {
      await save("owner", { accessId, metric: "OFFLINE", offlineMinutes: 15, ignoreQuietHours: accessId === "BB" });
    }
    await readings("AA", 40, 20, { temperature: 20 });
    await readings("BB", 40, 20, { temperature: 20 });
    await readings("CC", 5, 0, { temperature: 20 });
    const result = await checkRuuviAlerts(db, now);
    assert.deepEqual([result.started, result.events], [2, 1]);
    await processPendingEvents(db, { send, now: () => now });
    assert.deepEqual(sent.map((push) => push.title), ["2 Ruuvi-anturia lakkasi lähettämästä"]);
    assert.match(sent[0]!.body, /^Varasto, Sauna\. Viimeisin mittaus klo 02:40\.$/);
  });

  test("rules for a sensor the user can no longer see are kept but not checked", async () => {
    await save("viewer", { accessId: "AA", metric: "OFFLINE", offlineMinutes: 15, ignoreQuietHours: true });
    await db.householdMember.deleteMany({ where: { userId: "viewer" } });
    assert.deepEqual(await checkRuuviAlerts(db, now), { rules: 0, started: 0, ended: 0, events: 0 });
    assert.equal(await db.ruuviAlertRule.count(), 1);
  });

  test("battery low after an hour, once", async () => {
    await save("owner", { accessId: "AA", metric: "BATTERY" });
    await readings("AA", 70, 0, { temperature: 20, battery_voltage: 2.4 });
    const result = await checkRuuviAlerts(db, now);
    assert.deepEqual([result.started, result.events], [1, 1]);
    assert.equal((await checkRuuviAlerts(db, now)).events, 0);
  });
});
