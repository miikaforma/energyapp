import { test } from "node:test";
import assert from "node:assert/strict";
import { byHelsinkiDay, measuredMetrics, pointStats, toRuuviLatest, toRuuviSeries, formatMetric, RUUVI_METRICS, latestFromSeries } from "./ruuviSeries";

const row = (time: string, t: number, extra: Record<string, unknown> = {}) => ({
  time: new Date(time),
  avg_temperature: t,
  min_temperature: t - 1,
  max_temperature: t + 1,
  avg_pressure: 101300,
  min_pressure: 101200,
  max_pressure: 101400,
  avg_battery_voltage: 2.9,
  ...extra,
});

test("series: min/max per metric, pressure in hPa, battery without min/max columns", () => {
  const s = toRuuviSeries([row("2026-12-20T10:00:00Z", 20)]);
  assert.deepEqual([s.temperature[0]!.min, s.temperature[0]!.avg, s.temperature[0]!.max], [19, 20, 21]);
  assert.equal(s.pressure[0]!.avg, 1013);
  assert.equal(s.battery[0]!.min, 2.9);
  assert.equal(s.co2[0]!.avg, null);
});

test("measured metrics leave out what the sensor doesn't measure", () => {
  const tag = toRuuviSeries([row("2026-12-20T10:00:00Z", 20)]);
  assert.deepEqual(measuredMetrics(tag, {}).map((m) => m.key), ["temperature", "pressure", "battery"]);
  const air = toRuuviSeries([row("2026-12-20T10:00:00Z", 20, { avg_co2: 600 })]);
  assert.ok(measuredMetrics(air, {}).some((m) => m.key === "co2"));
});

test("stats: lowest of the minimums, highest of the maximums, with times", () => {
  const s = toRuuviSeries([row("2026-12-20T10:00:00Z", 20), row("2026-12-20T11:00:00Z", 25)]);
  const st = pointStats(s.temperature)!;
  assert.deepEqual([st.min, st.avg, st.max], [19, 22.5, 26]);
  assert.equal(st.maxAt!.toISOString(), "2026-12-20T11:00:00.000Z");
  assert.equal(pointStats([]), undefined);
});

test("days are Helsinki days, newest first", () => {
  // 21:30 UTC on the 19th is 23:30 in Helsinki (19th); 22:30 UTC is 00:30 on the 20th.
  const s = toRuuviSeries([row("2026-12-19T21:30:00Z", 10), row("2026-12-19T22:30:00Z", 12)]);
  assert.deepEqual(byHelsinkiDay(s.temperature).map((d) => d.day), ["2026-12-20", "2026-12-19"]);
});

test("latest raw reading and formatting", () => {
  const l = toRuuviLatest({ time: new Date("2026-12-20T10:00:00Z"), temperature: 21.46, pressure: 100500, battery_voltage: 3.01 });
  assert.equal(l.pressure, 1005);
  assert.equal(formatMetric(RUUVI_METRICS[0]!, l.temperature), "21,5 °C");
  assert.equal(formatMetric(RUUVI_METRICS[0]!, null), "–");
  assert.deepEqual(toRuuviLatest(null), {});
});

test("latestFromSeries takes each metric's last measured value", () => {
  const series = toRuuviSeries([
    { time: new Date("2026-12-01T10:00:00Z"), avg_temperature: 20, min_temperature: 19, max_temperature: 21, avg_humidity: 40, min_humidity: 40, max_humidity: 40 },
    { time: new Date("2026-12-01T10:15:00Z"), avg_temperature: 21, min_temperature: 21, max_temperature: 21, avg_humidity: null, min_humidity: null, max_humidity: null },
  ]);
  const latest = latestFromSeries(series);
  assert.equal(latest.temperature, 21);
  assert.equal(latest.humidity, 40);
  assert.equal(latest.time?.toISOString(), "2026-12-01T10:15:00.000Z");
});
