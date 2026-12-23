import { test } from "node:test";
import assert from "node:assert/strict";
import dayjs from "dayjs";
import {
  buildSolarSlots,
  daylightHours,
  endedSlots,
  forecastDiffPercent,
  solarEnergy,
  toHours,
  type SolarDayData,
} from "./solarDay";

const empty: SolarDayData = { pvForecast: [], cbase: [], actual: [] };

test("a normal day has 96 slots from Helsinki midnight", () => {
  const slots = buildSolarSlots("2026-12-23", empty);
  assert.equal(slots.length, 96);
  assert.equal(slots[0]!.time.toISOString(), "2026-12-22T22:00:00.000Z");
});

test("clock-change days have 92 and 100 slots", () => {
  assert.equal(buildSolarSlots("2026-03-29", empty).length, 92);
  assert.equal(buildSolarSlots("2026-10-25", empty).length, 100);
  assert.equal(toHours(buildSolarSlots("2026-10-25", empty)).length, 25);
});

test("each series lands in its slot; CBase covers its whole hour", () => {
  const data: SolarDayData = {
    pvForecast: [{ time: "2026-12-23T10:15:00.000Z", powerW: 200, cloudCover: 50, temperature: -1, ghi: 30 }],
    cbase: [{ time: "2026-12-23T10:00:00.000Z", powerW: 120 }],
    actual: [{ time: "2026-12-23T10:30:00.000Z", powerW: 80 }],
  };
  const slots = buildSolarSlots("2026-12-23", data);
  const at = (iso: string) => slots.find((s) => s.time.toISOString() === iso)!;
  assert.equal(at("2026-12-23T10:15:00.000Z").pvf, 200);
  assert.equal(at("2026-12-23T10:15:00.000Z").cloud, 50);
  assert.equal(at("2026-12-23T10:00:00.000Z").pvf, null);
  for (const m of ["00", "15", "30", "45"]) assert.equal(at(`2026-12-23T10:${m}:00.000Z`).cbase, 120);
  assert.equal(at("2026-12-23T11:00:00.000Z").cbase, null);
  assert.equal(at("2026-12-23T10:30:00.000Z").actual, 80);
});

test("energy sums quarter-hours and hours average them", () => {
  const data: SolarDayData = {
    pvForecast: ["10:00", "10:15", "10:30", "10:45"].map((t, i) => ({
      time: `2026-12-23T${t}:00.000Z`,
      powerW: 1000 * (i + 1),
      cloudCover: null,
      temperature: 0,
      ghi: 0,
    })),
    cbase: [{ time: "2026-12-23T10:00:00.000Z", powerW: 2000 }],
    actual: [],
  };
  const slots = buildSolarSlots("2026-12-23", data);
  assert.equal(solarEnergy(slots, "pvf"), 2.5); // (1+2+3+4) kW × ¼ h
  assert.equal(solarEnergy(slots, "cbase"), 2); // 2 kW for one hour
  assert.equal(solarEnergy(slots, "actual"), null);
  const hour = toHours(slots).find((h) => h.time.toISOString() === "2026-12-23T10:00:00.000Z")!;
  assert.equal(hour.pvf, 2500);
  assert.equal(daylightHours(slots).length, 1);
});

test("differences and ended slots", () => {
  assert.equal(forecastDiffPercent(1.2, 1), 19.999999999999996);
  assert.equal(forecastDiffPercent(1, 0.01), null);
  assert.equal(forecastDiffPercent(null, 1), null);
  const slots = buildSolarSlots("2026-12-23", empty);
  assert.equal(endedSlots(slots, dayjs("2026-12-23T10:20:00Z")).at(-1)!.time.toISOString(), "2026-12-23T10:00:00.000Z");
});
