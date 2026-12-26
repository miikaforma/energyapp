import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluateSource, isStale } from "./evaluate";

const age = { kind: "age" as const, minutes: 15 };
const solar = { kind: "age" as const, minutes: 120, daytimeOnly: true, months: [4, 10] as [number, number], whileProducingMinutes: 15 };
const prices = { kind: "prices" as const };
const fine = { staleSince: null, notifiedAt: null };
const at = (iso: string) => new Date(iso);
const minutesBefore = (date: Date, minutes: number) => new Date(date.getTime() - minutes * 60_000);

test("a source goes stale after its limit and recovers with fresh data", () => {
  const now = at("2026-12-20T12:00:00Z");
  assert.equal(evaluateSource(age, minutesBefore(now, 10), fine, now).kind, "none");
  assert.equal(evaluateSource(age, minutesBefore(now, 16), fine, now).kind, "stale");
  const stale = { staleSince: minutesBefore(now, 60), notifiedAt: minutesBefore(now, 60) };
  assert.equal(evaluateSource(age, minutesBefore(now, 70), stale, now).kind, "none");
  assert.equal(evaluateSource(age, minutesBefore(now, 1), stale, now).kind, "recovered");
});

test("reminders once a day for a week", () => {
  const now = at("2026-12-20T12:00:00Z");
  const newest = minutesBefore(now, 3 * 24 * 60);
  assert.equal(evaluateSource(age, newest, { staleSince: newest, notifiedAt: minutesBefore(now, 23 * 60) }, now).kind, "none");
  assert.equal(evaluateSource(age, newest, { staleSince: newest, notifiedAt: minutesBefore(now, 24 * 60) }, now).kind, "remind");
  const longAgo = minutesBefore(now, 8 * 24 * 60);
  assert.equal(evaluateSource(age, longAgo, { staleSince: longAgo, notifiedAt: minutesBefore(now, 25 * 60) }, now).kind, "none");
});

test("a source without data for a month isn't watched, unless it is already stale", () => {
  const now = at("2026-12-20T12:00:00Z");
  assert.equal(evaluateSource(age, null, fine, now).kind, "unused");
  assert.equal(evaluateSource(age, minutesBefore(now, 31 * 24 * 60), fine, now).kind, "unused");
  const stale = { staleSince: minutesBefore(now, 40 * 24 * 60), notifiedAt: minutesBefore(now, 33 * 24 * 60) };
  assert.equal(evaluateSource(age, minutesBefore(now, 40 * 24 * 60), stale, now).kind, "none");
});

test("solar data is expected only in daytime, April to October", () => {
  const noon = at("2026-06-20T09:00:00Z"); // 12:00 in Helsinki
  const evening = at("2026-06-20T17:00:00Z"); // 20:00
  const old = minutesBefore(noon, 180);
  assert.equal(isStale(solar, old, noon), true);
  assert.equal(isStale(solar, minutesBefore(evening, 300), evening), null);
  assert.equal(evaluateSource(solar, minutesBefore(evening, 300), fine, evening).kind, "none");
  const stale = { staleSince: old, notifiedAt: old };
  assert.equal(evaluateSource(solar, minutesBefore(evening, 5), stale, evening).kind, "recovered");
});

test("prices: today's before 15:00, tomorrow's from 15:00 Helsinki", () => {
  const morning = at("2026-12-20T10:00:00Z"); // 12:00 in Helsinki
  const afternoon = at("2026-12-20T13:30:00Z"); // 15:30
  const todayLast = at("2026-12-20T21:45:00Z"); // 23:45 on the 20th
  const tomorrowLast = at("2026-12-21T21:45:00Z"); // 23:45 on the 21st
  assert.equal(isStale(prices, todayLast, morning), false);
  assert.equal(isStale(prices, todayLast, afternoon), true);
  assert.equal(isStale(prices, tomorrowLast, afternoon), false);
  assert.equal(isStale(prices, null, morning), true);
  assert.equal(evaluateSource(prices, null, fine, morning).kind, "stale");
});

test("solar isn't watched in winter, when snow can cover the panels", () => {
  const winterNoon = at("2026-12-20T10:00:00Z");
  const old = minutesBefore(winterNoon, 10 * 24 * 60);
  assert.equal(isStale(solar, old, winterNoon), null);
  assert.equal(evaluateSource(solar, old, fine, winterNoon).kind, "none");
  // An outage still open in October ends with fresh data in November.
  const stale = { staleSince: old, notifiedAt: old };
  assert.equal(evaluateSource(solar, minutesBefore(winterNoon, 5), stale, winterNoon).kind, "recovered");
});

test("solar readings that stop mid-production are an outage all year; the evening's 0 W isn't", () => {
  const winterNoon = at("2026-12-20T10:00:00Z");
  const stoppedAt = minutesBefore(winterNoon, 20);
  assert.equal(evaluateSource(solar, stoppedAt, fine, winterNoon, 560).kind, "stale");
  assert.equal(evaluateSource(solar, minutesBefore(winterNoon, 10), fine, winterNoon, 560).kind, "none");
  assert.equal(evaluateSource(solar, stoppedAt, fine, winterNoon, 0).kind, "none");
  assert.equal(evaluateSource(solar, stoppedAt, fine, winterNoon, null).kind, "none");
});
