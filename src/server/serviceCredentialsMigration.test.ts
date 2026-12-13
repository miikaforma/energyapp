import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@energyapp/generated/client";

// Checks the data steps of the service_credentials migration against the
// MELCloud rows in scripts/test-db-seed.sql. Runs via `node scripts/test-db.mjs`,
// before authz.test.ts truncates the data.
const url = process.env.TEST_DATABASE_URL;

describe("service credentials migration", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let db: PrismaClient;

  before(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });
  after(async () => {
    await db.$disconnect();
  });

  test("one credential per MELCloud account, keeping the freshest token", async () => {
    const credentials = await db.serviceCredential.findMany({ orderBy: { email: "asc" } });
    assert.deepEqual(
      credentials.map(({ type, email, password, token }) => ({ type, email, password, token })),
      [
        { type: "MELCLOUD", email: "cabin@test", password: "secret-2", token: null },
        { type: "MELCLOUD", email: "heat@test", password: "secret-1", token: "token-new" },
      ],
    );
  });

  test("devices point to their account's credential", async () => {
    const credentialId = async (email: string) => (await db.serviceCredential.findFirstOrThrow({ where: { email } })).id;
    const devices = await db.serviceAccess.findMany({
      where: { type: "MELCLOUD" },
      select: { accessId: true, credentialId: true },
      orderBy: { accessId: "asc" },
    });
    const heat = await credentialId("heat@test");
    assert.deepEqual(devices, [
      { accessId: "1001", credentialId: heat },
      { accessId: "1002", credentialId: heat },
      { accessId: "1003", credentialId: await credentialId("cabin@test") },
    ]);
    const others = await db.serviceAccess.count({ where: { type: { not: "MELCLOUD" }, credentialId: { not: null } } });
    assert.equal(others, 0);
  });
});
