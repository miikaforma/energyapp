import assert from "node:assert/strict";
import test from "node:test";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import { daysToSync } from "./melcloudSync";

dayjs.extend(utc);
dayjs.extend(timezone);

const now = dayjs.tz("2026-12-14 10:30", "Europe/Helsinki");
const days = (stored: Parameters<typeof daysToSync>[0], availableFrom: Date | null = null) =>
  daysToSync(stored, now, availableFrom).map((d) => d.format("YYYY-MM-DD"));
const stored = (day: string, hours: number, lastUpdate: string) => ({ day, hours, lastUpdate: new Date(lastUpdate) });

test("nothing stored: the last 13 days and today", () => {
  const result = days([]);
  assert.equal(result.length, 14);
  assert.equal(result[0], "2026-12-01");
  assert.equal(result.at(-1), "2026-12-14");
});

test("complete past days are skipped; partial or early-written ones are fetched again", () => {
  const result = days([
    stored("2026-12-12", 24, "2026-12-13T08:00:00Z"), // complete
    stored("2026-12-11", 23, "2026-12-12T08:00:00Z"), // DST-length day, complete
    stored("2026-12-13", 24, "2026-12-13T20:00:00Z"), // written before the day ended (22:00 local)
    stored("2026-12-10", 10, "2026-12-12T08:00:00Z"), // partial
  ]);
  assert.ok(!result.includes("2026-12-12"));
  assert.ok(!result.includes("2026-12-11"));
  assert.ok(result.includes("2026-12-13"));
  assert.ok(result.includes("2026-12-10"));
  assert.equal(result.at(-1), "2026-12-14");
});

test("days before the device's availableFrom are skipped", () => {
  assert.deepEqual(days([], new Date("2026-12-12T12:00:00Z")), ["2026-12-12", "2026-12-13", "2026-12-14"]);
});
