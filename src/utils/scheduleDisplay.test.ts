import assert from "node:assert/strict";
import test from "node:test";
import { formatDayLabel, formatDuration, formatTimeRange, groupSlotRuns } from "./scheduleDisplay";

const quarter = 15 * 60 * 1000;

test("groups back-to-back slots and splits on gaps", () => {
  const starts = [0, quarter, 2 * quarter, 4 * quarter, 5 * quarter];
  const runs = groupSlotRuns([...starts].reverse(), (start) => start);
  assert.deepEqual(runs.map(({ start, end }) => [start, end]), [
    [0, 3 * quarter],
    [4 * quarter, 6 * quarter],
  ]);
});

test("splits runs when neighbouring items differ", () => {
  const items = [
    { start: 0, on: true },
    { start: quarter, on: true },
    { start: 2 * quarter, on: false },
  ];
  const runs = groupSlotRuns(items, (item) => item.start, (previous, item) => previous.on === item.on);
  assert.deepEqual(runs.map((run) => run.items.length), [2, 1]);
});

test("formats durations, ranges and day labels", () => {
  assert.equal(formatDuration(45 * 60 * 1000), "45 min");
  assert.equal(formatDuration(3 * 60 * 60 * 1000), "3 h");
  assert.equal(formatDuration(195 * 60 * 1000), "3 h 15 min");
  // 22:00–01:00 Helsinki time across midnight.
  assert.equal(formatTimeRange(Date.parse("2026-12-07T20:00:00Z"), Date.parse("2026-12-07T23:00:00Z")), "22:00–01:00");
  assert.equal(formatDayLabel("2026-12-07", "2026-12-07"), "Tänään");
  assert.equal(formatDayLabel("2026-12-08", "2026-12-07"), "Huomenna ti 8.12.");
  assert.equal(formatDayLabel("2026-12-09", "2026-12-07"), "ke 9.12.");
});
