import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";

import { PrismaPg } from "@prisma/adapter-pg";

import { PrismaClient } from "@energyapp/generated/client";

// Checks prisma/scripts_manual/datahub_account.sql (#49), which scripts/test-db.mjs
// runs with account_name=Koti and endpoint=http://datahub:80/ against the
// metering points in scripts/test-db-seed.sql, before authz.test.ts truncates them.
const url = process.env.TEST_DATABASE_URL;

describe("datahub account rollout script", { skip: url ? false : "TEST_DATABASE_URL not set" }, () => {
  let db: PrismaClient;

  before(() => {
    db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
  });
  after(async () => {
    await db.$disconnect();
  });

  test("creates the account and links the existing metering points", async () => {
    const accounts = await db.datahubAccount.findMany({ include: { meteringPoints: { select: { metering_point_ean: true } } } });
    assert.deepEqual(
      accounts.map(({ name, endpoint, meteringPoints }) => ({ name, endpoint, eans: meteringPoints.map((p) => p.metering_point_ean) })),
      [{ name: "Koti", endpoint: "http://datahub:80", eans: ["ean-1"] }],
    );
  });

  test("existing metering points keep netted readings (reading type migration)", async () => {
    const point = await db.meteringPoint.findUniqueOrThrow({ where: { metering_point_ean: "ean-1" } });
    assert.equal(point.reading_type, "BN02");
  });
});
