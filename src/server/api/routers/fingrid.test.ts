import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, test } from "node:test";

// Runs against a migrated throwaway database: `node scripts/test-db.mjs`.
const url = process.env.TEST_DATABASE_URL;

describe("Datahub update and metered data routers", { skip: url ? false : "TEST_DATABASE_URL not set" }, async () => {
  const { appRouter } = await import("@energyapp/server/api/root");
  const { db } = await import("@energyapp/server/db");
  const { setKeycloakStatusSourceForTests } = await import("@energyapp/server/userStatus");
  const { refreshContinuousAggregates } = await import("@energyapp/server/integration/datahub");

  // Fake FingridDatahubLogger instances: /ok answers 200, /expired 401 (login required).
  const requests: { path: string; ean: string; readingType: string }[] = [];
  let server: Server;
  let base = "";
  before(async () => {
    server = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk: Buffer) => (body += chunk.toString()));
      req.on("end", () => {
        const request = JSON.parse(body) as { MeteringPointEAN: string; ReadingType: string };
        requests.push({ path: req.url ?? "", ean: request.MeteringPointEAN, readingType: request.ReadingType });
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
        reading_type: "BN01",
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
    // ean2 is netted (the site also produces); the others are measured, the default.
    await db.meteringPoint.update({ where: { metering_point_ean: "ean2" }, data: { reading_type: "BN02" } });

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
    // Each asks for its own reading type: "0" measured, "100" netted.
    assert.deepEqual(requests.map((r) => `${r.path} ${r.ean} ${r.readingType}`).sort(), [
      "/expired/datahub/updateConsumptions ean2 100",
      "/ok/datahub/updateConsumptions ean1 0",
      "/ok/datahub/updateConsumptions ean1 0",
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

  test("consumption pages read one metering point of the selected household", async () => {
    const home = await db.household.create({ data: { name: "Koti", members: { create: { userId: "owner", role: "OWNER" } } } });
    const cabin = await db.household.create({ data: { name: "Mökki", members: { create: { userId: "owner", role: "OWNER" } } } });
    const named = async (ean: string, name: string, householdId: number, type: "AG01" | "AG02") => {
      await db.serviceAccess.create({ data: { accessId: ean, accessName: name, type: "METERING_POINT", householdId } });
      await db.meteringPoint.create({ data: { metering_point_ean: ean, type } });
    };
    await named("643006655045497648", "A talo", home.id, "AG01"); // code 4549764
    await named("643006655011111110", "B talli", home.id, "AG01"); // code 1111111
    await named("643006655047115885", "C aurinko", home.id, "AG02"); // code 4711588
    await named("643003825100572389", "Mökki", cabin.id, "AG01"); // code 10057238

    const time = new Date("2026-11-15T10:00:00Z");
    await db.energies.createMany({
      data: [
        ["4549764", 1],
        ["1111111", 1],
        ["4711588", 6],
        ["10057238", 1],
      ].map(([code, measureType]) => ({
        time,
        metering_point_code: code as string,
        measure_type: measureType as number,
        contract_type: 2,
        measure_unit: "kWh",
        value: 1,
        // The views build hours from 2024 on from PT15M rows.
        resolution_duration: "PT15M",
      })),
    });
    await refreshContinuousAggregates();

    const atHome = call("owner", `energyapp-household=${home.id}`);
    const codes = async (meteringPointEan?: string) =>
      (await atHome.datahub.getConsumptions({ timePeriod: "PT1H" as never, ...range, meteringPointEan })).consumptions.map(
        (row) => (row as unknown as { metering_point_code: string }).metering_point_code,
      );

    assert.deepEqual(await atHome.datahub.getMeteringPoints({ type: "AG01" }), [
      { ean: "643006655045497648", name: "A talo" },
      { ean: "643006655011111110", name: "B talli" },
    ]);
    assert.deepEqual(await codes(), ["4549764"]); // the first point by default
    assert.deepEqual(await codes("643006655011111110"), ["1111111"]);
    assert.deepEqual(await codes("643003825100572389"), ["4549764"]); // another household's point: ignored

    const productions = await atHome.datahub.getProductions({ timePeriod: "PT1H" as never, ...range });
    assert.deepEqual(productions.productions.map((row) => (row as unknown as { metering_point_code: string }).metering_point_code), ["4711588"]);

    // The tabs follow the metering point types.
    const types = (await atHome.access.getUserAccesses()).map((a) => (a as { meteringPointType?: string }).meteringPointType).sort();
    assert.deepEqual(types, ["AG01", "AG01", "AG02"]);

    // A user without metering points sees nothing.
    await db.user.create({ data: { id: "stranger", email: "stranger@test" } });
    assert.deepEqual((await call("stranger").datahub.getConsumptions({ timePeriod: "PT1H" as never, ...range })).consumptions, []);
  });
});
