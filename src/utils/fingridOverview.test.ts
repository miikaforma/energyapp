import assert from "node:assert/strict";
import { describe, test } from "node:test";
import dayjs from "dayjs";
import { FingridEvents, FingridHourEnergyEvents, FingridRealTimeEvents } from "@energyapp/shared/constants";
import { fingridNow, forecastHours, type FingridRow } from "./fingridOverview";

const now = dayjs("2026-12-20T13:24:00Z"); // 15:24 in Helsinki

/** 15-minute rows of one dataset from `from` for `hours` hours. */
const quarters = (dataset_id: number, from: string, hours: number, value: (i: number) => number): FingridRow[] =>
  Array.from({ length: hours * 4 }, (_, i) => ({
    dataset_id,
    start_time: dayjs(from).add(i * 15, "minute").toDate(),
    value: value(i),
  }));

describe("fingridNow", () => {
  test("totals, import and the mix by size", () => {
    const view = fingridNow([
      { dataset_id: FingridRealTimeEvents.AllProduction, start_time: now.toDate(), value: 9000 },
      { dataset_id: FingridRealTimeEvents.AllConsumption, start_time: now.toDate(), value: 10000 },
      { dataset_id: FingridRealTimeEvents.Nuclear, start_time: now.toDate(), value: 4500 },
      { dataset_id: FingridRealTimeEvents.Wind, start_time: now.toDate(), value: 900 },
    ])!;
    assert.equal(view.balance, -1000);
    assert.equal(view.selfSufficiency, 0.9);
    assert.deepEqual(view.sources.slice(0, 2).map((s) => [s.name, s.share]), [["Ydinvoima", 0.5], ["Tuulivoima", 0.1]]);
    assert.equal(view.sources.length, 7); // sources without a value show 0
  });

  test("nothing without the totals", () => {
    assert.equal(fingridNow([]), undefined);
  });
});

describe("forecastHours", () => {
  test("averages quarters per hour from the current hour on", () => {
    const hours = forecastHours(
      quarters(FingridHourEnergyEvents.ConsumptionForecast_Updating, "2026-12-20T12:00:00Z", 3, (i) => 1000 + i * 10),
      now,
    );
    // 12:00 UTC is before the current hour (13:00 UTC): left out.
    assert.deepEqual(hours.map((h) => [h.time.toISOString(), h.consumption]), [
      ["2026-12-20T13:00:00.000Z", 1055],
      ["2026-12-20T14:00:00.000Z", 1095],
    ]);
  });

  test("production stops at the end of tomorrow, wind goes as far as it reaches", () => {
    const hours = forecastHours(
      [
        ...quarters(FingridHourEnergyEvents.ProductionForecast_Updating, "2026-12-20T13:00:00Z", 5 * 24, () => 8000),
        ...quarters(FingridEvents.OnceInHour_Wind, "2026-12-20T13:00:00Z", 48, () => 2000),
        ...quarters(FingridEvents.OnceInDay_Wind, "2026-12-20T13:00:00Z", 72, () => 1500),
      ],
      now,
    );
    // Tomorrow ends 21.12. 24:00 Helsinki = 21.12. 22:00 UTC.
    const withProduction = hours.filter((h) => h.production !== undefined);
    assert.equal(withProduction[withProduction.length - 1]!.time.toISOString(), "2026-12-21T21:00:00.000Z");
    // The hourly wind forecast first, then the daily one; the chart ends with the last.
    assert.equal(hours[0]!.wind, 2000);
    assert.equal(hours[hours.length - 1]!.wind, 1500);
    assert.equal(hours[hours.length - 1]!.time.toISOString(), "2026-12-23T12:00:00.000Z");
  });

  test("no forecasts, no hours", () => {
    assert.deepEqual(forecastHours([], now), []);
  });
});
