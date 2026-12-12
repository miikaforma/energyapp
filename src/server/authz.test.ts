import assert from "node:assert/strict";
import { after, before, beforeEach, describe, test } from "node:test";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@energyapp/generated/client";
import type { accessType, householdRole } from "@energyapp/generated/enums";
import { assertAccess, getAccessLevel, listAccessible } from "./authz";

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("authz (user_effective_access)", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let db: PrismaClient;

  before(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });
  after(async () => {
    await db.$disconnect();
  });
  beforeEach(async () => {
    await db.$executeRawUnsafe(
      `TRUNCATE "resourceGrant", "householdMember", "userAccess", "serviceAccess", "household", "user" RESTART IDENTITY CASCADE`,
    );
  });

  const user = (id: string) => db.user.create({ data: { id, email: `${id}@test` } });
  const household = (name: string) => db.household.create({ data: { name } });
  const member = (householdId: number, userId: string, role: householdRole) =>
    db.householdMember.create({ data: { householdId, userId, role } });
  const source = (accessId: string, householdId: number, type: accessType = "SHELLY", restricted = false) =>
    db.serviceAccess.create({ data: { accessId, householdId, type, restricted } });
  const grant = (accessId: string, userId: string, level: "VIEW" | "CONTROL" | "MANAGE") =>
    db.resourceGrant.create({ data: { accessId, userId, level } });
  const level = (userId: string, accessId: string, type: accessType = "SHELLY") =>
    getAccessLevel(db, userId, accessId, type);

  test("household roles map to access levels", async () => {
    const home = await household("Koti");
    await source("dev1", home.id);
    for (const [id, role] of [["o", "OWNER"], ["a", "ADMIN"], ["m", "MEMBER"], ["v", "VIEWER"]] as const) {
      await user(id);
      await member(home.id, id, role);
    }
    assert.equal(await level("o", "dev1"), "MANAGE");
    assert.equal(await level("a", "dev1"), "MANAGE");
    assert.equal(await level("m", "dev1"), "CONTROL");
    assert.equal(await level("v", "dev1"), "VIEW");
  });

  test("restricted data sources are hidden from members and viewers only", async () => {
    const home = await household("Koti");
    await source("sauna", home.id, "SHELLY", true);
    for (const [id, role] of [["o", "OWNER"], ["a", "ADMIN"], ["m", "MEMBER"], ["v", "VIEWER"]] as const) {
      await user(id);
      await member(home.id, id, role);
    }
    assert.equal(await level("o", "sauna"), "MANAGE");
    assert.equal(await level("a", "sauna"), "MANAGE");
    assert.equal(await level("m", "sauna"), null);
    assert.equal(await level("v", "sauna"), null);
  });

  test("a resource grant gives access to a restricted source and to outsiders", async () => {
    const home = await household("Koti");
    await source("sauna", home.id, "SHELLY", true);
    await user("m");
    await member(home.id, "m", "MEMBER");
    await user("outsider");
    await grant("sauna", "m", "VIEW");
    await grant("sauna", "outsider", "CONTROL");
    assert.equal(await level("m", "sauna"), "VIEW");
    assert.equal(await level("outsider", "sauna"), "CONTROL");
  });

  test("grants only add access: the higher of role and grant wins", async () => {
    const home = await household("Koti");
    await source("dev1", home.id);
    await user("v");
    await member(home.id, "v", "VIEWER");
    await user("m");
    await member(home.id, "m", "MEMBER");
    await grant("dev1", "v", "MANAGE");
    await grant("dev1", "m", "VIEW");
    assert.equal(await level("v", "dev1"), "MANAGE");
    assert.equal(await level("m", "dev1"), "CONTROL");
  });

  test("membership of one household gives nothing in another", async () => {
    const home = await household("Koti");
    const cabin = await household("Mökki");
    await source("cabin-heat", cabin.id, "MELCLOUD");
    await user("o");
    await member(home.id, "o", "OWNER");
    assert.equal(await level("o", "cabin-heat", "MELCLOUD"), null);
  });

  test("listAccessible filters by type and minimum level", async () => {
    const home = await household("Koti");
    await source("dev1", home.id);
    await source("dev2", home.id);
    await source("tag1", home.id, "RUUVI");
    await user("v");
    await member(home.id, "v", "VIEWER");
    await grant("dev2", "v", "CONTROL");
    assert.deepEqual((await listAccessible(db, "v", "SHELLY")).sort(), ["dev1", "dev2"]);
    assert.deepEqual(await listAccessible(db, "v", "SHELLY", "CONTROL"), ["dev2"]);
    assert.deepEqual(await listAccessible(db, "v", "SHELLY", "MANAGE"), []);
    assert.deepEqual(await listAccessible(db, "v", "RUUVI"), ["tag1"]);
  });

  test("assertAccess rejects missing access, too low a level and the wrong type", async () => {
    const home = await household("Koti");
    await source("dev1", home.id);
    await user("v");
    await member(home.id, "v", "VIEWER");
    await user("nobody");

    assert.equal(await assertAccess(db, "v", "dev1", "SHELLY"), "VIEW");
    const forbidden = { code: "FORBIDDEN" };
    await assert.rejects(assertAccess(db, "nobody", "dev1", "SHELLY"), forbidden);
    await assert.rejects(assertAccess(db, "v", "dev1", "SHELLY", "CONTROL"), forbidden);
    await assert.rejects(assertAccess(db, "v", "dev1", "RUUVI"), forbidden);
  });
});
