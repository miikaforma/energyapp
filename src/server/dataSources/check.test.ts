import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("Data source check", { skip: url ? false : "TEST_DATABASE_URL not set" }, async () => {
  const { db } = await import("@energyapp/server/db");
  const { appRouter } = await import("@energyapp/server/api/root");
  const { checkDataSources } = await import("@energyapp/server/dataSources/check");
  const { processPendingEvents } = await import("@energyapp/server/notifications/sender");
  const { setKeycloakStatusSourceForTests } = await import("@energyapp/server/userStatus");
  type SendPush = NonNullable<Parameters<typeof processPendingEvents>[1]>["send"];

  const call = (id: string) =>
    appRouter.createCaller({
      db,
      headers: new Headers(),
      session: { user: { id, email: `${id}@test` }, expires: "2099-01-01" },
    } as never);

  let sent: { endpoint: string; title: string; body: string }[] = [];
  const send: SendPush = async (target, message) => {
    sent.push({ endpoint: target.endpoint, title: message.title, body: message.body });
    return "sent";
  };
  const MINUTE = 60_000;
  // 12:00 in Helsinki: before tomorrow's prices are due.
  const now = new Date("2026-12-20T10:00:00Z");
  const ago = (minutes: number, base = now) => new Date(base.getTime() - minutes * MINUTE).toISOString();
  const pricesUntil = async (lastIso: string) => {
    await db.$executeRawUnsafe(
      `INSERT INTO day_ahead_prices ("time", currency, in_domain, out_domain, price, measure_unit)
       SELECT t, 'EUR', 'FI', 'FI', 5, 'MWh' FROM generate_series($1::timestamptz - interval '1 day', $1::timestamptz, interval '1 hour') AS t
       ON CONFLICT DO NOTHING`,
      lastIso,
    );
  };

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      `TRUNCATE "dataSourceStatus", "notificationEvent", "notificationPreference", "notificationSettings", "userPushSubscription",
        ruuvi_measurements, day_ahead_prices, shelly_historical_data, homewizard_measurements, melcloud, fingrid_latest_data,
        solarman_inverter_data, "session", "account", "user" RESTART IDENTITY CASCADE`,
    );
    sent = [];
    for (const id of ["boss", "user"]) {
      await db.user.create({ data: { id, email: `${id}@test` } });
      await db.account.create({ data: { userId: id, type: "oauth", provider: "keycloak", providerAccountId: `kc-${id}` } });
      await db.userPushSubscription.create({ data: { endpoint: `https://push.test/${id}`, p256dh: "k", auth: "a", spotPrices: false, userId: id } });
      // Both turn the push on; only the instance admin may get it.
      await db.notificationPreference.create({ data: { userId: id, type: "DATA_SOURCE_STALE", target: "", enabled: true } });
    }
    setKeycloakStatusSourceForTests(async (id) =>
      id === "kc-boss" ? { state: "active", roles: ["energyapp-admin"] } : { state: "active", roles: ["default-roles-master"] },
    );
  });
  after(async () => {
    await db.$disconnect();
  });

  test("unused sources are skipped; missing prices are reported", async () => {
    const result = await checkDataSources(db, now);
    assert.deepEqual(result, { stale: ["SPOT_PRICES"], recovered: [], reminded: [] });
  });

  test("a stopped source notifies instance admins once, then the recovery replaces it", async () => {
    await pricesUntil("2026-12-20T21:00:00Z");
    await db.$executeRawUnsafe(`INSERT INTO ruuvi_measurements ("time", mac, temperature) VALUES ($1::timestamptz, 'AA', 20)`, ago(20));

    assert.deepEqual(await checkDataSources(db, now), { stale: ["RUUVI"], recovered: [], reminded: [] });
    // Still stale five minutes later: no second push.
    const later = new Date(now.getTime() + 5 * MINUTE);
    assert.deepEqual(await checkDataSources(db, later), { stale: [], recovered: [], reminded: [] });

    await processPendingEvents(db, { send, now: () => later });
    assert.deepEqual(sent, [{ endpoint: "https://push.test/boss", title: "Ruuvi-data ei päivity", body: "Uusin data klo 11:40. Tarkista RuuviIngestor." }]);

    const back = new Date(now.getTime() + 60 * MINUTE);
    await db.$executeRawUnsafe(`INSERT INTO ruuvi_measurements ("time", mac, temperature) VALUES ($1::timestamptz, 'AA', 20)`, ago(1, back));
    assert.deepEqual(await checkDataSources(db, back), { stale: [], recovered: ["RUUVI"], reminded: [] });
    sent = [];
    await processPendingEvents(db, { send, now: () => back });
    assert.deepEqual(sent.map((push) => [push.title, push.body]), [["Ruuvi-data palasi", "Katko 1 h 20 min."]]);

    const status = await call("boss").admin.dataSources();
    const ruuvi = status.find((source) => source.key === "RUUVI")!;
    assert.equal(ruuvi.staleSince, null);
    assert.equal(ruuvi.lastDataAt?.toISOString(), ago(1, back));
  });

  test("a daily reminder while a source stays stale", async () => {
    await db.$executeRawUnsafe(`INSERT INTO ruuvi_measurements ("time", mac, temperature) VALUES ($1::timestamptz, 'AA', 20)`, ago(20));
    await pricesUntil("2026-12-20T21:00:00Z");
    await checkDataSources(db, now);
    const nextDay = new Date(now.getTime() + 24 * 60 * MINUTE);
    await pricesUntil("2026-12-21T21:00:00Z");
    assert.deepEqual(await checkDataSources(db, nextDay), { stale: [], recovered: [], reminded: ["RUUVI"] });
  });

  test("only instance admins can turn the push on and see the status", async () => {
    await assert.rejects(call("user").notification.setPreference({ type: "DATA_SOURCE_STALE", target: "", enabled: true }), (error: { code?: string }) => error.code === "FORBIDDEN");
    await assert.rejects(call("user").admin.dataSources(), (error: { code?: string }) => error.code === "FORBIDDEN");
    await call("boss").notification.setPreference({ type: "DATA_SOURCE_STALE", target: "", enabled: true });
    assert.equal((await call("boss").notification.get()).dataSources, true);
  });
});
