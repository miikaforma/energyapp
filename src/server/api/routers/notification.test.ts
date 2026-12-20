import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("notification sender and settings", { skip: url ? false : "TEST_DATABASE_URL not set" }, async () => {
  const { appRouter } = await import("@energyapp/server/api/root");
  const { db } = await import("@energyapp/server/db");
  const { setKeycloakStatusSourceForTests } = await import("@energyapp/server/userStatus");
  const { processPendingEvents } = await import("@energyapp/server/notifications/sender");
  type SendPush = NonNullable<Parameters<typeof processPendingEvents>[1]>["send"];

  // Fake Keycloak; setting it again also clears the cached statuses.
  const setAdmins = (...admins: string[]) =>
    setKeycloakStatusSourceForTests(async (id) =>
      admins.includes(id.slice(3)) ? { state: "active", roles: ["energyapp-admin"] } : { state: "active", roles: [] },
    );
  const call = (id: string) =>
    appRouter.createCaller({
      db,
      headers: new Headers(),
      session: { user: { id, email: `${id}@test` }, expires: "2099-01-01" },
    } as never);
  const rejects = (promise: Promise<unknown>, code: string) =>
    assert.rejects(promise, (error: { code?: string }) => error.code === code);

  const user = async (id: string, ...endpoints: string[]) => {
    await db.user.create({ data: { id, email: `${id}@test` } });
    await db.account.create({ data: { userId: id, type: "oauth", provider: "keycloak", providerAccountId: `kc-${id}` } });
    for (const endpoint of endpoints) {
      await db.userPushSubscription.create({ data: { endpoint, p256dh: "k", auth: "a", spotPrices: false, userId: id } });
    }
  };
  const prefer = (userId: string, type: "SHELLY_RUN_STARTED" | "SHELLY_RUN_ENDED" | "SPOT_PRICES_PUBLISHED", target = "") =>
    db.notificationPreference.create({ data: { userId, type, target } });

  // Fake push service: records what was sent; answers per endpoint.
  let sent: { endpoint: string; title: string; body: string; ttl: number }[] = [];
  let answers: Record<string, "sent" | "gone" | "retry"> = {};
  const send: SendPush = async (target, message, options) => {
    sent.push({ endpoint: target.endpoint, title: message.title, body: message.body, ttl: options.ttlSeconds });
    return answers[target.endpoint] ?? "sent";
  };
  const now = new Date("2026-12-19T12:00:00Z"); // 14:00 in Helsinki
  const run = (at = now) => processPendingEvents(db, { send, now: () => at });
  const event = (data: { type: "SHELLY_RUN_STARTED" | "SPOT_PRICES_PUBLISHED"; deviceId?: string; groupKey?: string; occurredAt?: Date }) =>
    db.notificationEvent.create({ data: { occurredAt: now, data: { startedAt: now.toISOString(), powerW: 1440 }, ...data } });

  let homeId = 0;
  beforeEach(async () => {
    await db.$executeRawUnsafe(
      `TRUNCATE "notificationEvent", "notificationPreference", "notificationSettings", "userPushSubscription", "shellyGroup",
        "resourceGrant", "householdMember", "serviceAccess", "household", "session", "account", "user" RESTART IDENTITY CASCADE`,
    );
    sent = [];
    answers = {};
    setAdmins();
    await user("owner", "https://push.test/owner-phone", "https://push.test/owner-laptop");
    await user("viewer", "https://push.test/viewer");
    await user("outsider", "https://push.test/outsider");
    const home = await db.household.create({
      data: { name: "Koti", members: { create: [{ userId: "owner", role: "OWNER" }, { userId: "viewer", role: "VIEWER" }] } },
    });
    homeId = home.id;
    for (const accessId of ["heater-1", "heater-2"]) {
      await db.serviceAccess.create({ data: { accessId, accessName: `Vaihe ${accessId.slice(-1)}`, type: "SHELLY", householdId: home.id } });
    }
  });
  after(async () => {
    await db.$disconnect();
  });

  test("a device event goes once to every endpoint of users who want it and can see the device", async () => {
    await prefer("owner", "SHELLY_RUN_STARTED", "device:heater-1");
    await prefer("viewer", "SHELLY_RUN_STARTED", "device:heater-1");
    await prefer("outsider", "SHELLY_RUN_STARTED", "device:heater-1"); // no access: never sent
    await prefer("owner", "SHELLY_RUN_ENDED", "device:heater-1"); // another type
    const { id } = await event({ type: "SHELLY_RUN_STARTED", deviceId: "heater-1" });

    assert.deepEqual(await run(), { events: 1, sent: 3 });
    assert.deepEqual(sent.map((s) => s.endpoint).sort(), ["https://push.test/owner-laptop", "https://push.test/owner-phone", "https://push.test/viewer"]);
    assert.deepEqual(sent[0], { endpoint: sent[0]!.endpoint, title: "Vaihe 1", body: "Kulutus alkoi klo 14:00 (1,4 kW).", ttl: 3600 });
    assert.ok((await db.notificationEvent.findUniqueOrThrow({ where: { id } })).processedAt);

    sent = [];
    assert.deepEqual(await run(), { events: 0, sent: 0 });
  });

  test("the Datahub login push goes only to users who are still instance admins (#52)", async () => {
    // Both chose it while admins; only the owner still is.
    await db.notificationPreference.create({ data: { userId: "owner", type: "DATAHUB_LOGIN_REQUIRED", target: "" } });
    await db.notificationPreference.create({ data: { userId: "viewer", type: "DATAHUB_LOGIN_REQUIRED", target: "" } });
    setAdmins("owner");
    await db.datahubAccount.deleteMany(); // left by other test files
    const account = await db.datahubAccount.create({ data: { name: "Miika", endpoint: "http://logger:80" } });
    await db.notificationEvent.create({
      data: { type: "DATAHUB_LOGIN_REQUIRED", datahubAccountId: account.id, tag: `datahub-login-${account.id}`, occurredAt: now, data: { since: now.toISOString(), reminder: false } },
    });

    assert.deepEqual(await run(), { events: 1, sent: 2 });
    assert.deepEqual(sent.map((s) => s.endpoint).sort(), ["https://push.test/owner-laptop", "https://push.test/owner-phone"]);
    assert.equal(sent[0]!.title, "Datahub-tili vaatii kirjautumisen");
    assert.match(sent[0]!.body, /Tilin Miika/);
    assert.equal(sent[0]!.ttl, 24 * 3600);
    await db.datahubAccount.deleteMany();
  });

  test("quiet hours, gone endpoints, retries and stale events", async () => {
    await prefer("owner", "SHELLY_RUN_STARTED", "device:heater-1");
    await prefer("viewer", "SHELLY_RUN_STARTED", "device:heater-1");
    await db.notificationSettings.create({ data: { userId: "viewer", quietHoursStart: "13:00", quietHoursEnd: "15:00" } });
    answers = { "https://push.test/owner-phone": "gone", "https://push.test/owner-laptop": "retry" };
    const { id } = await event({ type: "SHELLY_RUN_STARTED", deviceId: "heater-1" });

    await run();
    assert.deepEqual(sent.map((s) => s.endpoint).sort(), ["https://push.test/owner-laptop", "https://push.test/owner-phone"]);
    assert.equal(await db.userPushSubscription.count({ where: { endpoint: "https://push.test/owner-phone" } }), 0);
    // The failed endpoint keeps the event pending, and only it is tried again.
    assert.equal((await db.notificationEvent.findUniqueOrThrow({ where: { id } })).processedAt, null);
    sent = [];
    answers = {};
    await run(new Date(now.getTime() + 60_000));
    assert.deepEqual(sent.map((s) => s.endpoint), ["https://push.test/owner-laptop"]);

    // Older than its TTL (1 h for Shelly): dropped without sending.
    sent = [];
    await event({ type: "SHELLY_RUN_STARTED", deviceId: "heater-1", occurredAt: new Date(now.getTime() - 2 * 3_600_000) });
    assert.deepEqual(await run(), { events: 1, sent: 0 });
  });

  test("a group event needs the user's own group and every device in it", async () => {
    await db.shellyGroup.create({
      data: { groupKey: "group_heater", name: "Lämminvesivaraaja", userId: "owner", devices: { connect: [{ accessId: "heater-1" }, { accessId: "heater-2" }] } },
    });
    await prefer("owner", "SHELLY_RUN_STARTED", "group:group_heater");
    await event({ type: "SHELLY_RUN_STARTED", groupKey: "group_heater" });
    await run();
    assert.deepEqual([...new Set(sent.map((s) => s.title))], ["Lämminvesivaraaja"]);

    // heater-2 moves to another household: the group is no longer fully visible.
    const other = await db.household.create({ data: { name: "Muu" } });
    await db.serviceAccess.update({ where: { accessId: "heater-2" }, data: { householdId: other.id } });
    sent = [];
    await event({ type: "SHELLY_RUN_STARTED", groupKey: "group_heater" });
    await run();
    assert.equal(sent.length, 0);
  });

  test("settings: choices are checked against access, the admin event against the realm role", async () => {
    await db.shellyGroup.create({ data: { groupKey: "group_heater", name: "Varaaja", userId: "owner", devices: { connect: [{ accessId: "heater-1" }] } } });

    await call("viewer").notification.setPreference({ type: "SHELLY_RUN_STARTED", target: "device:heater-1", enabled: true });
    await rejects(call("outsider").notification.setPreference({ type: "SHELLY_RUN_STARTED", target: "device:heater-1", enabled: true }), "FORBIDDEN");
    await rejects(call("viewer").notification.setPreference({ type: "SHELLY_RUN_STARTED", target: "group:group_heater", enabled: true }), "NOT_FOUND");
    await rejects(call("owner").notification.setPreference({ type: "SHELLY_OFFLINE", target: "group:group_heater", enabled: true }), "BAD_REQUEST");
    await rejects(call("owner").notification.setPreference({ type: "DATAHUB_LOGIN_REQUIRED", target: "", enabled: true }), "FORBIDDEN");
    setAdmins("owner");
    await call("owner").notification.setPreference({ type: "DATAHUB_LOGIN_REQUIRED", target: "", enabled: true });
    await call("owner").notification.setPreference({ type: "SHELLY_RUN_ENDED", target: "group:group_heater", enabled: true });

    const settings = await call("owner").notification.get();
    assert.equal(settings.datahubLogin, true);
    assert.deepEqual(settings.groups, [{ target: "group:group_heater", name: "Varaaja", enabled: ["SHELLY_RUN_ENDED"] }]);
    assert.deepEqual(settings.devices.map((d) => d.target), ["device:heater-1", "device:heater-2"]);
    assert.deepEqual((await call("viewer").notification.get()).devices[0]?.enabled, ["SHELLY_RUN_STARTED"]);

    await call("viewer").notification.setPreference({ type: "SHELLY_RUN_STARTED", target: "device:heater-1", enabled: false });
    assert.equal(await db.notificationPreference.count({ where: { userId: "viewer" } }), 0);

    await rejects(call("owner").notification.setQuietHours({ start: "22:00", end: "22:00" }), "BAD_REQUEST");
    await call("owner").notification.setQuietHours({ start: "22:00", end: "07:00" });
    assert.equal((await call("owner").notification.get()).quietHoursStart, "22:00");
    assert.ok(homeId > 0);
  });

  test("a browser belongs to whoever subscribed it last", async () => {
    await call("viewer").notification.subscribe({ endpoint: "https://push.test/owner-phone", p256dh: "k2", auth: "a2" });
    const rows = await db.userPushSubscription.findMany({ where: { endpoint: "https://push.test/owner-phone" } });
    assert.deepEqual(rows.map((row) => row.userId), ["viewer"]);
    await call("owner").notification.unsubscribe({ endpoint: "https://push.test/owner-phone" }); // not theirs any more
    assert.equal(await db.userPushSubscription.count({ where: { endpoint: "https://push.test/owner-phone" } }), 1);

    // The device list: only your own, and you can remove only your own.
    const own = (await call("owner").notification.get()).subscriptions;
    assert.deepEqual(own.map((s) => s.endpoint), ["https://push.test/owner-laptop"]);
    const viewers = await db.userPushSubscription.findMany({ where: { userId: "viewer" } });
    await call("owner").notification.removeSubscription({ id: viewers[0]!.id });
    assert.equal(await db.userPushSubscription.count({ where: { userId: "viewer" } }), viewers.length);
    await call("owner").notification.removeSubscription({ id: own[0]!.id });
    assert.equal(await db.userPushSubscription.count({ where: { userId: "owner" } }), 0);
  });
});
