import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@energyapp/generated/client";

// Checks the data steps of the households migration and
// prisma/scripts_manual/household_owner.sql against scripts/test-db-seed.sql.
// Runs via `node scripts/test-db.mjs`, before authz.test.ts truncates the data.
const url = process.env.TEST_DATABASE_URL;

describe("households migration", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let db: PrismaClient;

  before(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });
  after(async () => {
    await db.$disconnect();
  });

  const effective = async (userId: string) =>
    (await db.user_effective_access.findMany({ where: { userId }, orderBy: { accessId: "asc" } }))
      .map(({ accessId, level }) => `${accessId}:${level}`);

  test("one household owns every data source", async () => {
    const households = await db.household.findMany();
    assert.equal(households.length, 1);
    const sources = await db.serviceAccess.findMany({ select: { householdId: true } });
    assert.equal(sources.length, 7);
    assert.ok(sources.every((source) => source.householdId === households[0]!.id));
  });

  test("the owner script makes the owner OWNER and drops their redundant grants", async () => {
    const members = await db.householdMember.findMany({ select: { userId: true, role: true } });
    assert.deepEqual(members, [{ userId: "owner", role: "OWNER" }]);
    assert.equal(await db.resourceGrant.count({ where: { userId: "owner" } }), 0);
    assert.deepEqual(await effective("owner"), [
      "1001:MANAGE", "1002:MANAGE", "1003:MANAGE",
      "ean-1:MANAGE", "shelly-1:MANAGE", "shelly-2:MANAGE", "unused:MANAGE",
    ]);
  });

  test("everyone else keeps exactly their old data sources", async () => {
    // Metering points come over at MANAGE, everything else at CONTROL;
    // duplicate old rows collapse into one grant.
    assert.deepEqual(await effective("family"), ["ean-1:MANAGE", "shelly-1:CONTROL"]);
    assert.deepEqual(await effective("friend"), ["shelly-2:CONTROL"]);
  });
});
