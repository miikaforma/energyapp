import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { after, beforeEach, describe, test } from "node:test";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

dayjs.extend(utc);
dayjs.extend(timezone);

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("MELCloud credentials and background sync", { skip: url ? false : "TEST_DATABASE_URL not set" }, async () => {
  // Imported lazily: the app's db module connects to DATABASE_URL.
  const { appRouter } = await import("@energyapp/server/api/root");
  const { db } = await import("@energyapp/server/db");
  const { setKeycloakStatusSourceForTests } = await import("@energyapp/server/userStatus");
  const { setCredentialsKeyForTests, isEncrypted } = await import("@energyapp/server/credentials");
  const { setMelCloudClientForTests, MelCloudLoginError } = await import("@energyapp/server/integration/melcloudClient");
  const { getCredentialToken, CredentialBlockedError } = await import("@energyapp/server/melcloudCredentials");
  const { syncMelcloud } = await import("@energyapp/server/melcloudSync");

  // Fake MELCloud: one account per email, and a count of logins.
  const accounts: Record<string, { password: string; devices: { deviceId: string; name: string }[] }> = {
    "heat@example.com": { password: "right", devices: [{ deviceId: "11", name: "Olohuone" }, { deviceId: "12", name: "Makuuhuone" }] },
  };
  let logins = 0;
  setMelCloudClientForTests({
    async login(email, password) {
      logins++;
      if (accounts[email]?.password !== password) throw new MelCloudLoginError(1);
      return { token: `token-${email}-${logins}`, expiresAt: new Date("2099-01-01") };
    },
    async listDevices(token) {
      const email = Object.keys(accounts).find((e) => token.startsWith(`token-${e}-`));
      return email ? accounts[email]!.devices : [];
    },
  });

  const call = (id: string) =>
    appRouter.createCaller({
      db,
      headers: new Headers(),
      session: { user: { id, email: `${id}@test` }, expires: "2099-01-01" },
    } as never);
  const rejects = (promise: Promise<unknown>, code: string) =>
    assert.rejects(promise, (error: { code?: string }) => error.code === code);
  const users = async (...ids: string[]) => {
    for (const id of ids) {
      await db.user.create({ data: { id, email: `${id}@test` } });
      await db.account.create({ data: { userId: id, type: "oauth", provider: "keycloak", providerAccountId: `kc-${id}` } });
    }
  };
  const household = (name: string, members: [string, "OWNER" | "ADMIN" | "MEMBER"][]) =>
    db.household.create({ data: { name, members: { create: members.map(([userId, role]) => ({ userId, role })) } } });

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      `TRUNCATE "resourceGrant", "householdMember", "serviceCredential", "serviceAccess", "household",
        "session", "account", "user", melcloud_hourly_energy_consumption RESTART IDENTITY CASCADE`,
    );
    setKeycloakStatusSourceForTests(async () => ({ state: "unknown" }));
    setCredentialsKeyForTests(randomBytes(32).toString("base64"));
    accounts["heat@example.com"]!.password = "right";
    logins = 0;
  });
  after(async () => {
    setMelCloudClientForTests(null);
    setCredentialsKeyForTests(undefined);
    await db.$disconnect();
  });

  test("connecting checks the login, stores it encrypted and lists the account's devices", async () => {
    await users("owner", "member", "other");
    const home = await household("Koti", [["owner", "OWNER"], ["member", "MEMBER"]]);
    const cabin = await household("Mökki", [["other", "OWNER"]]);
    await db.serviceAccess.create({ data: { accessId: "12", accessName: "x", type: "MELCLOUD", householdId: cabin.id } });

    await rejects(call("member").credential.connectMelcloud({ householdId: home.id, email: "heat@example.com", password: "right" }), "FORBIDDEN");
    await rejects(call("owner").credential.connectMelcloud({ householdId: home.id, email: "heat@example.com", password: "wrong" }), "BAD_REQUEST");
    assert.equal(await db.serviceCredential.count(), 0);

    const connected = await call("owner").credential.connectMelcloud({ householdId: home.id, email: "HEAT@example.com", password: "right" });
    assert.deepEqual(connected.devices.map((d) => [d.deviceId, d.status]), [["11", "available"], ["12", "otherHousehold"]]);
    const stored = await db.serviceCredential.findUniqueOrThrow({ where: { id: connected.credentialId } });
    assert.equal(stored.email, "heat@example.com");
    assert.ok(isEncrypted(stored.password) && isEncrypted(stored.token));
    assert.ok(!stored.password!.includes("right"));

    await call("owner").credential.addMelcloudDevices({ credentialId: connected.credentialId, deviceIds: ["11"] });
    await rejects(call("owner").credential.addMelcloudDevices({ credentialId: connected.credentialId, deviceIds: ["12"] }), "CONFLICT");
    await rejects(call("owner").credential.addMelcloudDevices({ credentialId: connected.credentialId, deviceIds: ["99"] }), "BAD_REQUEST");

    const [listed] = await call("owner").credential.list({ householdId: home.id });
    assert.deepEqual(listed, {
      id: connected.credentialId, type: "MELCLOUD", email: "heat@example.com", loginError: null, loginErrorAt: null,
      hasPassword: true, devices: [{ accessId: "11", accessName: "Olohuone", active: true }],
    });
    // The device shows up like any other data source.
    assert.deepEqual((await call("owner").melCloud.getDevices()).map((d) => d.accessId), ["11"]);
  });

  test("without CREDENTIALS_KEY nothing is stored", async () => {
    await users("owner");
    const home = await household("Koti", [["owner", "OWNER"]]);
    setCredentialsKeyForTests(null);
    await rejects(call("owner").credential.connectMelcloud({ householdId: home.id, email: "heat@example.com", password: "right" }), "PRECONDITION_FAILED");
    assert.equal(logins, 0);
    assert.equal(await db.serviceCredential.count(), 0);
  });

  test("legacy plaintext is encrypted on first use and the old copies are cleared", async () => {
    const home = await household("Koti", []);
    const credential = await db.serviceCredential.create({
      data: { householdId: home.id, type: "MELCLOUD", email: "heat@example.com", password: "right", token: "cached", tokenExpiresAt: new Date("2099-01-01") },
    });
    await db.serviceAccess.create({
      data: { accessId: "11", type: "MELCLOUD", householdId: home.id, credentialId: credential.id, email: "heat@example.com", password: "right", token: "cached" },
    });
    assert.equal(await getCredentialToken(db, credential.id), "cached");
    assert.equal(logins, 0);
    const stored = await db.serviceCredential.findUniqueOrThrow({ where: { id: credential.id } });
    assert.ok(isEncrypted(stored.password) && isEncrypted(stored.token));
    const source = await db.serviceAccess.findUniqueOrThrow({ where: { accessId: "11" } });
    assert.deepEqual([source.password, source.token], [null, null]);
    assert.equal(await getCredentialToken(db, credential.id), "cached");
  });

  test("a refused login blocks the credential until the password is updated", async () => {
    await users("owner");
    const home = await household("Koti", [["owner", "OWNER"]]);
    const { credentialId } = await call("owner").credential.connectMelcloud({ householdId: home.id, email: "heat@example.com", password: "right" });
    await db.serviceCredential.update({ where: { id: credentialId }, data: { tokenExpiresAt: new Date("2000-01-01") } });
    accounts["heat@example.com"]!.password = "changed-in-melcloud";

    await assert.rejects(getCredentialToken(db, credentialId), MelCloudLoginError);
    const before = logins;
    await assert.rejects(getCredentialToken(db, credentialId), CredentialBlockedError);
    assert.equal(logins, before, "a blocked credential doesn't try to log in");
    const [listed] = await call("owner").credential.list({ householdId: home.id });
    assert.ok(listed!.loginError);

    await rejects(call("owner").credential.updatePassword({ credentialId, password: "wrong" }), "BAD_REQUEST");
    await call("owner").credential.updatePassword({ credentialId, password: "changed-in-melcloud" });
    assert.equal((await call("owner").credential.list({ householdId: home.id }))[0]!.loginError, null);
    assert.ok(await getCredentialToken(db, credentialId));
  });

  test("an account is removed only when none of its devices is active", async () => {
    await users("owner");
    const home = await household("Koti", [["owner", "OWNER"]]);
    const { credentialId } = await call("owner").credential.connectMelcloud({ householdId: home.id, email: "heat@example.com", password: "right" });
    await call("owner").credential.addMelcloudDevices({ credentialId, deviceIds: ["11"] });
    await rejects(call("owner").credential.remove({ credentialId }), "PRECONDITION_FAILED");
    await call("owner").household.setSourceActive({ accessId: "11", active: false });
    await call("owner").credential.remove({ credentialId });
    assert.equal((await db.serviceAccess.findUniqueOrThrow({ where: { accessId: "11" } })).credentialId, null);
  });

  test("moving a device gives the target household its own copy of the login", async () => {
    await users("owner");
    const home = await household("Koti", [["owner", "OWNER"]]);
    const cabin = await household("Mökki", [["owner", "OWNER"]]);
    const { credentialId } = await call("owner").credential.connectMelcloud({ householdId: home.id, email: "heat@example.com", password: "right" });
    await call("owner").credential.addMelcloudDevices({ credentialId, deviceIds: ["11", "12"] });
    await call("owner").household.moveSource({ accessId: "12", householdId: cabin.id });
    const moved = await db.serviceAccess.findUniqueOrThrow({ where: { accessId: "12" }, include: { credential: true } });
    assert.equal(moved.credential!.householdId, cabin.id);
    assert.notEqual(moved.credentialId, credentialId);
    assert.ok(await getCredentialToken(db, moved.credentialId!));
  });

  test("background sync fetches missing days and skips blocked logins", async () => {
    const home = await household("Koti", []);
    const ok = await db.serviceCredential.create({ data: { householdId: home.id, type: "MELCLOUD", email: "a@test" } });
    const blocked = await db.serviceCredential.create({
      data: { householdId: home.id, type: "MELCLOUD", email: "b@test", loginError: "x", loginErrorAt: new Date() },
    });
    await db.serviceAccess.createMany({ data: [
      { accessId: "21", type: "MELCLOUD", householdId: home.id, credentialId: ok.id },
      { accessId: "22", type: "MELCLOUD", householdId: home.id, credentialId: ok.id },
      { accessId: "23", type: "MELCLOUD", householdId: home.id, credentialId: blocked.id },
      { accessId: "24", type: "MELCLOUD", householdId: home.id, credentialId: ok.id, availableTo: new Date() },
    ] });
    const now = dayjs.tz("2026-12-14 10:00", "Europe/Helsinki");
    // Device 21 already has a complete 2026-12-13.
    const day = dayjs.tz("2026-12-13", "Europe/Helsinki");
    await db.melcloud_hourly_energy_consumption.createMany({
      data: Array.from({ length: 24 }, (_, h) => ({
        time: day.add(h, "hour").toDate(), device_id: 21, heating: 0, cooling: 0, auto: 0, dry: 0, fan: 0, other: 0,
        updatedAt: new Date("2026-12-14T06:00:00Z"),
      })),
    });

    const calls: string[] = [];
    const result = await syncMelcloud(db, {
      now,
      delayMs: 0,
      fetchDay: async (deviceId, from) => {
        calls.push(`${deviceId}:${from.format("MM-DD")}`);
        if (deviceId === "22" && from.format("MM-DD") === "12-05") throw new Error("network");
      },
    });
    const forDevice = (id: string) => calls.filter((c) => c.startsWith(`${id}:`)).map((c) => c.slice(id.length + 1));
    assert.equal(forDevice("21").length, 13);
    assert.ok(!forDevice("21").includes("12-13"));
    assert.deepEqual(forDevice("22"), ["12-01", "12-02", "12-03", "12-04", "12-05"], "stops at the first error");
    assert.deepEqual(forDevice("23"), [], "blocked login");
    assert.deepEqual(forDevice("24"), [], "inactive device");
    assert.deepEqual(result, { fetched: 13 + 4, failed: 1 });
  });

  test("a refused login during sync stops the other devices of that account", async () => {
    const home = await household("Koti", []);
    const credential = await db.serviceCredential.create({ data: { householdId: home.id, type: "MELCLOUD", email: "a@test" } });
    await db.serviceAccess.createMany({ data: [
      { accessId: "31", type: "MELCLOUD", householdId: home.id, credentialId: credential.id },
      { accessId: "32", type: "MELCLOUD", householdId: home.id, credentialId: credential.id },
    ] });
    const calls: string[] = [];
    await syncMelcloud(db, {
      delayMs: 0,
      fetchDay: async (deviceId) => {
        calls.push(deviceId);
        throw new MelCloudLoginError(1);
      },
    });
    assert.deepEqual(calls, ["31"]);
  });
});
