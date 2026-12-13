import assert from "node:assert/strict";
import { after, beforeEach, describe, test } from "node:test";

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("household and admin routers", { skip: url ? false : "TEST_DATABASE_URL not set" }, async () => {
  // Imported lazily: the app's db module connects to DATABASE_URL.
  const { appRouter } = await import("@energyapp/server/api/root");
  const { db } = await import("@energyapp/server/db");
  const { setKeycloakStatusSourceForTests } = await import("@energyapp/server/userStatus");
  type KeycloakStatus = Awaited<ReturnType<Parameters<typeof setKeycloakStatusSourceForTests>[0]>>;

  // Fake Keycloak: users by Keycloak id; anyone not listed is "unknown" (Keycloak down).
  let keycloak: Record<string, KeycloakStatus> = {};
  const setKeycloak = (statuses: Record<string, KeycloakStatus>) => {
    keycloak = statuses;
    setKeycloakStatusSourceForTests(async (id) => keycloak[id] ?? { state: "unknown" });
  };

  const call = (id: string, cookie?: string) =>
    appRouter.createCaller({
      db,
      headers: new Headers(cookie ? { cookie } : {}),
      session: { user: { id, email: `${id}@test` }, expires: "2099-01-01" },
    } as never);

  const rejects = (promise: Promise<unknown>, code: string) =>
    assert.rejects(promise, (error: { code?: string }) => error.code === code);

  const users = async (...ids: string[]) => {
    for (const id of ids) {
      await db.user.create({ data: { id, email: `${id}@test` } });
      await db.account.create({
        data: { userId: id, type: "oauth", provider: "keycloak", providerAccountId: `kc-${id}` },
      });
    }
  };
  const household = async (name: string, members: [string, "OWNER" | "ADMIN" | "MEMBER" | "VIEWER"][]) =>
    db.household.create({
      data: { name, members: { create: members.map(([userId, role]) => ({ userId, role })) } },
    });
  const source = (accessId: string, householdId: number, type: "SHELLY" | "METERING_POINT" | "RUUVI" = "SHELLY") =>
    db.serviceAccess.create({ data: { accessId, accessName: accessId, type, householdId } });

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      `TRUNCATE "resourceGrant", "householdMember", "userAccess", "contracts", "meteringPoint", "datahubAccount", "serviceAccess",
        "household", "session", "account", "user", shelly_device_state RESTART IDENTITY CASCADE`,
    );
    setKeycloak({});
  });
  after(async () => {
    await db.$disconnect();
  });

  test("instance admin comes from the Keycloak realm role", async () => {
    await users("boss", "user");
    setKeycloak({
      "kc-boss": { state: "active", roles: ["energyapp-admin"] },
      "kc-user": { state: "active", roles: ["default-roles-master"] },
    });
    assert.equal((await call("boss").household.me()).isInstanceAdmin, true);
    assert.equal((await call("user").household.me()).isInstanceAdmin, false);
    await rejects(call("user").admin.households(), "FORBIDDEN");
  });

  test("Keycloak down: requests go through, but nobody is admin", async () => {
    await users("boss");
    setKeycloak({});
    const me = await call("boss").household.me();
    assert.deepEqual(me, { isInstanceAdmin: false, canCreateHousehold: false });
  });

  test("a user disabled in Keycloak is signed out", async () => {
    await users("gone");
    await db.session.create({ data: { sessionToken: "t", userId: "gone", expires: new Date("2099-01-01") } });
    setKeycloak({ "kc-gone": { state: "gone" } });
    await rejects(call("gone").household.list(), "UNAUTHORIZED");
    assert.equal(await db.session.count({ where: { userId: "gone" } }), 0);
  });

  test("only the instance admin creates households (default HOUSEHOLD_CREATION)", async () => {
    await users("boss", "user");
    setKeycloak({ "kc-boss": { state: "active", roles: ["energyapp-admin"] } });
    await rejects(call("user").household.create({ name: "Oma" }), "FORBIDDEN");
    const created = await call("boss").household.create({ name: "Oma" });
    const member = await db.householdMember.findFirstOrThrow({ where: { householdId: created.id } });
    assert.deepEqual([member.userId, member.role], ["boss", "OWNER"]);
  });

  test("membership rules: ADMIN adds members, OWNER changes roles, the last OWNER stays", async () => {
    await users("owner", "admin", "new", "other");
    const home = await household("Koti", [["owner", "OWNER"], ["admin", "ADMIN"]]);
    await call("admin").household.addMember({ id: home.id, email: "NEW@test", role: "MEMBER" });
    await rejects(call("admin").household.addMember({ id: home.id, email: "other@test", role: "ADMIN" }), "FORBIDDEN");
    await rejects(call("admin").household.setMemberRole({ id: home.id, userId: "owner", role: "MEMBER" }), "FORBIDDEN");
    await rejects(call("owner").household.addMember({ id: home.id, email: "nobody@test", role: "MEMBER" }), "NOT_FOUND");
    await rejects(call("owner").household.setMemberRole({ id: home.id, userId: "owner", role: "ADMIN" }), "PRECONDITION_FAILED");
    await rejects(call("owner").household.removeMember({ id: home.id, userId: "owner" }), "PRECONDITION_FAILED");
    await call("new").household.removeMember({ id: home.id, userId: "new" });
    assert.equal(await db.householdMember.count({ where: { householdId: home.id } }), 2);
  });

  test("grants and restricted sources", async () => {
    await users("owner", "member", "friend");
    const home = await household("Koti", [["owner", "OWNER"], ["member", "MEMBER"]]);
    await source("sauna", home.id);
    await source("heater", home.id);

    await rejects(call("member").household.setGrant({ accessId: "sauna", email: "friend@test", level: "VIEW" }), "FORBIDDEN");
    await call("owner").household.setGrant({ accessId: "sauna", email: "friend@test", level: "VIEW" });

    // The friend sees the household as shared, with only the shared source and no members.
    const [shared] = await call("friend").household.list();
    assert.equal(shared!.role, null);
    const seen = await call("friend").household.get({ id: home.id });
    assert.deepEqual(seen.sources.map((s) => s.accessId), ["sauna"]);
    assert.deepEqual(seen.members, []);
    assert.deepEqual(seen.sources[0]!.grants, []);

    await call("owner").household.setRestricted({ accessId: "heater", restricted: true });
    const memberView = await call("member").household.get({ id: home.id });
    assert.deepEqual(memberView.sources.map((s) => s.accessId), ["sauna"]);

    await rejects(call("owner").household.removeGrant({ accessId: "sauna", userId: "owner" }), "PRECONDITION_FAILED");
    await call("owner").household.removeGrant({ accessId: "sauna", userId: "friend" });
    assert.deepEqual(await call("friend").household.list(), []);
  });

  test("moving a source needs OWNER/ADMIN in both households", async () => {
    await users("owner", "cabinOwner");
    const home = await household("Koti", [["owner", "OWNER"]]);
    const cabin = await household("Mökki", [["cabinOwner", "OWNER"], ["owner", "MEMBER"]]);
    await source("heatpump", home.id);
    await rejects(call("owner").household.moveSource({ accessId: "heatpump", householdId: cabin.id }), "FORBIDDEN");
    await db.householdMember.updateMany({ where: { householdId: cabin.id, userId: "owner" }, data: { role: "ADMIN" } });
    await call("owner").household.moveSource({ accessId: "heatpump", householdId: cabin.id });
    assert.equal((await db.serviceAccess.findUniqueOrThrow({ where: { accessId: "heatpump" } })).householdId, cabin.id);
    await rejects(call("cabinOwner").household.delete({ id: cabin.id }), "PRECONDITION_FAILED");
    await call("owner").household.delete({ id: home.id });
  });

  test("the instance admin manages households without seeing their data", async () => {
    await users("boss", "owner");
    setKeycloak({ "kc-boss": { state: "active", roles: ["energyapp-admin"] } });
    const created = await call("boss").admin.createHousehold({ name: "Koti", ownerEmail: "owner@test" });
    await source("dev1", created.id);
    const [listed] = await call("boss").admin.households();
    assert.deepEqual([listed!.name, listed!.owners, listed!.sourceCount], ["Koti", ["owner@test"], 1]);
    await rejects(call("boss").household.get({ id: created.id }), "NOT_FOUND");
    assert.deepEqual(await call("boss").shelly.getDevices(), []);
  });

  test("unassigned Shellys can be assigned to a household", async () => {
    await users("boss", "owner");
    setKeycloak({ "kc-boss": { state: "active", roles: ["energyapp-admin"] } });
    const home = await household("Koti", [["owner", "OWNER"]]);
    await source("known", home.id);
    await db.$executeRawUnsafe(`
      INSERT INTO shelly_device_state (device_id, last_seen_at, is_online, online_changed_at, last_power_w, is_consuming, updated_at)
      VALUES ('known', now(), true, now(), 0, false, now()), ('new-one', now(), true, now(), 0, false, now())`);
    assert.deepEqual((await call("boss").admin.unassignedShellys()).map((d) => d.deviceId), ["new-one"]);
    await call("boss").admin.assignShelly({ deviceId: "new-one", householdId: home.id, name: "Varaaja" });
    assert.deepEqual(await call("boss").admin.unassignedShellys(), []);
    assert.deepEqual((await call("owner").shelly.getDevices()).map((d) => d.accessId).sort(), ["known", "new-one"]);
    await rejects(call("boss").admin.assignShelly({ deviceId: "made-up", householdId: home.id, name: "x" }), "NOT_FOUND");
  });

  test("data pages show only the selected household", async () => {
    await users("me");
    const home = await household("Koti", [["me", "OWNER"]]);
    const cabin = await household("Mökki", [["me", "MEMBER"]]);
    await source("home-shelly", home.id);
    await source("cabin-shelly", cabin.id);
    await source("cabin-tag", cabin.id, "RUUVI");
    const devices = async (cookie?: string) =>
      (await call("me", cookie).shelly.getDevices()).map((d) => d.accessId);

    // Default: the first household by name.
    assert.deepEqual(await devices(), ["home-shelly"]);
    assert.deepEqual(await call("me").household.selection(), {
      households: [{ id: home.id, name: "Koti" }, { id: cabin.id, name: "Mökki" }],
      selectedId: home.id,
      role: "OWNER",
      isInstanceAdmin: false,
    });
    assert.deepEqual(await devices(`energyapp-household=${cabin.id}`), ["cabin-shelly"]);
    // A household the user has nothing in is ignored.
    assert.deepEqual(await devices("energyapp-household=999"), ["home-shelly"]);
    // Menus follow the selection too.
    const types = async (cookie?: string) => (await call("me", cookie).access.getUserAccesses()).map((a) => a.type).sort();
    assert.deepEqual(await types(), ["SHELLY"]);
    assert.deepEqual(await types(`energyapp-household=${cabin.id}`), ["RUUVI", "SHELLY"]);
    // Direct links to another household's data source still work.
    assert.equal((await call("me").ruuvi.getDevice({ id: "cabin-tag" })).accessId, "cabin-tag");
  });

  test("adding a metering point never takes over an existing one", async () => {
    await users("me");
    const home = await household("Koti", [["me", "OWNER"]]);
    const cabin = await household("Mökki", [["me", "OWNER"]]);
    await source("ean1", home.id, "METERING_POINT");
    await db.meteringPoint.create({ data: { metering_point_ean: "ean1", type: "AG01", street_name: "Kotitie" } });
    const atCabin = call("me", `energyapp-household=${cabin.id}`);

    await assert.rejects(
      atCabin.contract.upsertMeteringPoint({ metering_point_ean: "ean1", type: "AG01", isNew: true }),
      (e: { code?: string }) => e.code === "CONFLICT",
    );
    const kept = await db.meteringPoint.findUniqueOrThrow({ where: { metering_point_ean: "ean1" } });
    assert.equal(kept.street_name, "Kotitie");
    assert.equal((await db.serviceAccess.findUniqueOrThrow({ where: { accessId: "ean1" } })).householdId, home.id);

    // A new one goes to the selected household.
    await atCabin.contract.upsertMeteringPoint({ metering_point_ean: "ean2", type: "AG01", isNew: true });
    assert.equal((await db.serviceAccess.findUniqueOrThrow({ where: { accessId: "ean2" } })).householdId, cabin.id);
  });

  test("the metering point form gets the household to link to", async () => {
    await users("owner");
    const home = await household("Koti", [["owner", "OWNER"]]);
    await source("ean1", home.id, "METERING_POINT");
    await db.meteringPoint.create({ data: { metering_point_ean: "ean1", type: "AG01" } });
    assert.equal((await call("owner").contract.getMeteringPoint({ id: "ean1" })).householdId, home.id);
  });

  test("only the instance admin manages Datahub accounts and links metering points", async () => {
    await users("boss", "owner");
    setKeycloak({ "kc-boss": { state: "active", roles: ["energyapp-admin"] } });
    const home = await household("Koti", [["owner", "OWNER"]]);
    for (const ean of ["ean1", "ean2"]) {
      await source(ean, home.id, "METERING_POINT");
      await db.meteringPoint.create({ data: { metering_point_ean: ean, type: "AG01" } });
    }

    await rejects(call("owner").admin.datahubAccounts(), "FORBIDDEN");
    await rejects(call("owner").admin.linkDatahubAccount({ ean: "ean1", datahubAccountId: null }), "FORBIDDEN");

    const { id } = await call("boss").admin.createDatahubAccount({ name: "Miika", endpoint: "http://logger-1:80/" });
    await rejects(call("boss").admin.createDatahubAccount({ name: "Miika", endpoint: "http://logger-2:80" }), "CONFLICT");
    await rejects(call("boss").admin.createDatahubAccount({ name: "Bad", endpoint: "ftp://logger" }), "BAD_REQUEST");
    await call("boss").admin.linkDatahubAccount({ ean: "ean2", datahubAccountId: id });

    // Unlinked first; the admin sees EANs and household names only.
    assert.deepEqual(await call("boss").admin.datahubMeteringPoints(), [
      { ean: "ean1", type: "AG01", householdName: "Koti", datahubAccountId: null },
      { ean: "ean2", type: "AG01", householdName: "Koti", datahubAccountId: id },
    ]);
    assert.deepEqual(await call("boss").admin.datahubAccounts(), [
      { id, name: "Miika", endpoint: "http://logger-1:80", loginRequiredAt: null, meteringPointCount: 1 },
    ]);

    // The household sees the account's name, never its URL.
    const points = await call("owner").contract.getMeteringPoints();
    assert.deepEqual(points.map((p) => [p.metering_point_ean, p.datahubAccount]), [["ean1", null], ["ean2", { name: "Miika" }]]);

    // Deleting the account unlinks its points.
    await call("boss").admin.deleteDatahubAccount({ id });
    assert.equal((await db.meteringPoint.findUniqueOrThrow({ where: { metering_point_ean: "ean2" } })).datahubAccountId, null);
  });
});
