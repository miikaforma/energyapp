import assert from "node:assert/strict";
import test from "node:test";
import { getCheapestScheduleWindow, getCheapestScheduleWithMinimumHourBlocks, getNextNightRange, hasCompleteNightPrices } from "./cheapestScheduleWindow";

const makeSlots = (prices: number[]) => prices.map((price, index) => ({
  time: new Date(index * 15 * 60 * 1000),
  price,
}));

test("finds the cheapest complete continuous windows for each duration", () => {
  const slots = makeSlots([9, 8, 7, 6, 5, 4, 3, 2, 1, 0, -1, -2, -3]);
  for (const hours of [1, 2, 3] as const) {
    assert.deepEqual(getCheapestScheduleWindow([...slots].reverse(), hours), slots.slice(-hours * 4));
  }
});

test("does not bridge missing or duplicate intervals", () => {
  const slots = makeSlots([1, 1, 1, 1, 1, 1, 1, 1, 1]);
  assert.deepEqual(getCheapestScheduleWindow(slots.filter((_, index) => index !== 4), 2), []);
  assert.deepEqual(getCheapestScheduleWindow([...slots.slice(0, 3), slots[2]!], 1), []);
});

test("returns the earliest window when prices tie and no window when too short", () => {
  const slots = makeSlots([1, 1, 1, 1, 1]);
  assert.deepEqual(getCheapestScheduleWindow(slots, 1), slots.slice(0, 4));
  assert.deepEqual(getCheapestScheduleWindow(slots, 2), []);
});

test("next night uses Helsinki calendar time across daylight saving changes", () => {
  assert.deepEqual(getNextNightRange(Date.parse("2026-03-28T12:00:00Z")), {
    start: Date.parse("2026-03-28T20:00:00Z"),
    end: Date.parse("2026-03-29T04:00:00Z"),
  });
  assert.deepEqual(getNextNightRange(Date.parse("2026-10-24T12:00:00Z")), {
    start: Date.parse("2026-10-24T19:00:00Z"),
    end: Date.parse("2026-10-25T05:00:00Z"),
  });
});

test("uses the ongoing night after midnight and before 07:00", () => {
  const ongoingNight = {
    start: Date.parse("2026-12-07T20:00:00Z"),
    end: Date.parse("2026-12-08T05:00:00Z"),
  };
  // 00:01, 03:00 and 06:59 Helsinki time on 8.12.
  assert.deepEqual(getNextNightRange(Date.parse("2026-12-07T22:01:00Z")), ongoingNight);
  assert.deepEqual(getNextNightRange(Date.parse("2026-12-08T01:00:00Z")), ongoingNight);
  assert.deepEqual(getNextNightRange(Date.parse("2026-12-08T04:59:00Z")), ongoingNight);
  // From 07:00 onwards the coming night is used.
  assert.deepEqual(getNextNightRange(Date.parse("2026-12-08T05:00:00Z")), {
    start: Date.parse("2026-12-08T20:00:00Z"),
    end: Date.parse("2026-12-09T05:00:00Z"),
  });
  // 23:30 on 7.12. is the same night as 00:01 on 8.12.
  assert.deepEqual(getNextNightRange(Date.parse("2026-12-07T21:30:00Z")), ongoingNight);
});

test("night suggestions require every remaining quarter-hour price", () => {
  const start = Date.parse("2026-12-05T20:00:00Z");
  const end = start + 9 * 60 * 60 * 1000;
  const slots = makeSlots(Array(36).fill(1)).map((slot) => ({
    ...slot,
    time: new Date(start + slot.time.valueOf()),
  }));
  assert.equal(hasCompleteNightPrices(slots, start, end, start - 1), true);
  assert.equal(hasCompleteNightPrices(slots.slice(0, -1), start, end, start - 1), false);
  assert.equal(hasCompleteNightPrices(slots.filter((_, index) => index !== 8), start, end, start - 1), false);
  assert.equal(hasCompleteNightPrices(slots.slice(5), start, end, start + 4 * 15 * 60 * 1000), true);
});

test("finds the cheapest three hours in blocks of at least one hour", () => {
  const slots = makeSlots([1, 1, 1, 1, 100, 0, 0, 0, 0, 100, 0, 0, 0, 0, 100, -10, 100]);
  assert.deepEqual(getCheapestScheduleWithMinimumHourBlocks([...slots].reverse(), 3), [
    ...slots.slice(0, 4), ...slots.slice(5, 9), ...slots.slice(10, 14),
  ]);
});

test("allows blocks longer than one hour and excludes isolated cheap slots", () => {
  const slots = makeSlots([0, 0, 0, 0, 0, 100, 0, 0, 0, 0, 0, 0, 0, 100, -10, 100]);
  assert.deepEqual(getCheapestScheduleWithMinimumHourBlocks(slots, 3), [
    ...slots.slice(0, 5), ...slots.slice(6, 13),
  ]);
});

test("mixed selection needs twelve distinct slots in complete blocks", () => {
  const slots = makeSlots(Array(16).fill(1));
  assert.deepEqual(getCheapestScheduleWithMinimumHourBlocks(slots.slice(0, 11), 3), []);
  assert.deepEqual(getCheapestScheduleWithMinimumHourBlocks([...slots.slice(0, 11), slots[0]!], 3), []);
  assert.deepEqual(getCheapestScheduleWithMinimumHourBlocks(slots.filter((_, index) => index % 4 !== 3), 3), []);
  assert.deepEqual(getCheapestScheduleWithMinimumHourBlocks(slots, 3), slots.slice(0, 12));
});

test("finds the cheapest combinations for two, three, and four hours", () => {
  const slots = makeSlots([1, 1, 1, 1, 100, 2, 2, 2, 2, 100, 3, 3, 3, 3, 100, 4, 4, 4, 4]);
  for (const hours of [2, 3, 4] as const) {
    const expected = slots.filter((slot) => slot.price <= hours);
    assert.deepEqual(getCheapestScheduleWithMinimumHourBlocks(slots, hours), expected);
    assert.deepEqual(getCheapestScheduleWithMinimumHourBlocks(slots.slice(0, hours * 4 - 1), hours), []);
  }
});