import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("Datahub update router", { skip: url ? false : "TEST_DATABASE_URL not set" }, async () => {
  const { appRouter } = await import("@energyapp/server/api/root");
  const { db } = await import("@energyapp/server/db");
  const { setKeycloakStatusSourceForTests } = await import("@energyapp/server/userStatus");

  // Fake FingridDatahubLogger instances: /ok answers 200, /expired 401 (login required).
  const requests: { path: string; ean: string }[] = [];
  let server: Server;
  let base = "";
  before(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString()));
      req.on("end", () => {
        requests.push({ path: req.url ?? "", ean: (JSON.parse(body) as { MeteringPointEAN: string }).MeteringPointEAN });
        res.statusCode = req.url?.startsWith("/expired/") ? 401 : 200;
        res.end("{}");
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  const call = (id: string, cookie?: string) =>
    appRouter.createCaller({
      db,
      headers: new Headers(cookie ? { cookie } : {}),
      session: { user: { id, email: `${id}@test` }, expires: "2099-01-01" },
    } as never);

  // zodDay accepts strings; the inferred input type says Dayjs.
  const range = { startTime: "2026-11-01T00:00:00Z", endTime: "2026-11-30T23:00:00Z" } as unknown as { startTime: never; endTime: never };

  const point = async (ean: string, householdId: number, datahubAccountId: number | null) => {
    await db.serviceAccess.create({ data: { accessId: ean, accessName: `Paikka ${ean}`, type: "METERING_POINT", householdId } });
    await db.meteringPoint.create({ data: { metering_point_ean: ean, type: "AG01", datahubAccountId } });
  };
  const reading = (ean: string, periodStart: string) =>
    db.electricity_observations.create({
      data: {
        period_start: new Date(periodStart),
        metering_point_ean: ean,
        resolution_duration: "PT1H",
        product_type: "8716867000030",
        unit_type: "kWh",
        reading_type: "BN02",
        measurement_source: "FingridDatahub",
        quantity: 1.5,
        quality: "OK",
      },
    });

  beforeEach(async () => {
    await db.$executeRawUnsafe(
      `TRUNCATE "resourceGrant", "householdMember", "contracts", electricity_observations, energies, "meteringPoint",
        "datahubAccount", "serviceAccess", "household", "session", "account", "user" RESTART IDENTITY CASCADE`,
    );
    requests.length = 0;
    setKeycloakStatusSourceForTests(async () => ({ state: "unknown" }));
    await db.user.create({ data: { id: "owner", email: "owner@test" } });
  });
  after(async () => {
    server.close();
    await db.$disconnect();
  });

  test("updates only the selected household's points, each on its own", async () => {
    const home = await db.household.create({ data: { name: "Koti", members: { create: { userId: "owner", role: "OWNER" } } } });
    const cabin = await db.household.create({ data: { name: "Mökki", members: { create: { userId: "owner", role: "OWNER" } } } });
    const ok = await db.datahubAccount.create({ data: { name: "Miika", endpoint: `${base}/ok` } });
    const expired = await db.datahubAccount.create({ data: { name: "Maija", endpoint: `${base}/expired` } });
    await point("ean1", home.id, ok.id);
    await point("ean2", home.id, expired.id);
    await point("ean3", home.id, null);
    await point("ean4", cabin.id, ok.id);

    const results = await call("owner", `energyapp-household=${home.id}`).fingrid.updateDatahub({ timePeriod: "PT1H" as never, ...range });
    assert.deepEqual(
      results.map(({ ean, accountName, status }) => ({ ean, accountName, status })),
      [
        { ean: "ean1", accountName: "Miika", status: "no_data" },
        { ean: "ean2", accountName: "Maija", status: "login_required" },
        { ean: "ean3", accountName: null, status: "no_account" },
      ],
    );
    // ean1 fetched in both resolutions through its own account; ean4 (other household) not at all.
    assert.deepEqual(requests.map((r) => `${r.path} ${r.ean}`).sort(), [
      "/expired/datahub/updateConsumptions ean2",
      "/ok/datahub/updateConsumptions ean1",
      "/ok/datahub/updateConsumptions ean1",
    ]);
  });

  test("readings without a contract are skipped, the rest are calculated", async () => {
    const home = await db.household.create({ data: { name: "Koti", members: { create: { userId: "owner", role: "OWNER" } } } });
    await point("ean1", home.id, null);
    await db.contracts.create({
      data: {
        metering_point_ean: "ean1",
        contract_type: 2,
        start_date: new Date("2026-11-10T00:00:00Z"),
        basic_fee: 0,
        day_fee: 10,
        night_fee: 8,
        basic_fee_transfer: 0,
        day_fee_transfer: 3,
        night_fee_transfer: 2,
        tax_fee_transfer: 2.8,
      },
    });
    await reading("ean1", "2026-11-05T10:00:00Z"); // before the contract
    await reading("ean1", "2026-11-15T10:00:00Z");

    const [result] = await call("owner").fingrid.recalculateWithContract(range);
    assert.equal(result!.status, "missing_contract");
    assert.deepEqual((await db.energies.findMany()).map((e) => e.time.toISOString()), ["2026-11-15T10:00:00.000Z"]);
  });

  test("a user sees no other household's points", async () => {
    const other = await db.user.create({ data: { id: "other", email: "other@test" } });
    const home = await db.household.create({ data: { name: "Koti", members: { create: { userId: "owner", role: "OWNER" } } } });
    await point("ean1", home.id, null);
    assert.deepEqual(await call(other.id).fingrid.recalculateWithContract(range), []);
  });
});
