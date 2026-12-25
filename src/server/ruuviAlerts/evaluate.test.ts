import assert from "node:assert/strict";
import test from "node:test";

import { evaluateBattery, evaluateLimit, evaluateOffline, heldFor, type AlertState, type Bucket } from "./evaluate";

const MINUTE = 60_000;
const now = new Date("2026-12-26T12:00:00.000Z");
const idle: AlertState = { activeSince: null, activeSide: null, activeValue: null, lastSeenAt: null };
/** One bucket per minute ending at `now`, the newest last; value per minute. */
const minutes = (values: number[]): Bucket[] =>
  values.map((value, index) => ({
    start: now.getTime() - (values.length - index) * MINUTE,
    min: value,
    max: value,
    avg: value,
  }));
const fresh = new Date(now.getTime() - 30_000);
const rule = { metric: "TEMPERATURE" as const, lowLimit: 5, highLimit: null };

test("a run allows short gaps but not long ones", () => {
  const buckets = minutes([1, 1, 1, 1, 1, 1]);
  assert.equal(heldFor(buckets, (b) => b.avg < 5, MINUTE, 3 * MINUTE)?.ms, 6 * MINUTE);
  const gap = buckets.filter((_b, index) => index !== 2);
  assert.equal(heldFor(gap, (b) => b.avg < 5, MINUTE, 3 * MINUTE)?.ms, 6 * MINUTE);
  const longGap = [buckets[0]!, ...buckets.slice(5)];
  assert.equal(heldFor(longGap, (b) => b.avg < 5, MINUTE, 3 * MINUTE)?.ms, MINUTE);
});

test("starts only after five minutes past the limit", () => {
  assert.deepEqual(evaluateLimit(rule, idle, minutes([6, 6, 4.8, 4.7, 4.6, 4.6]), fresh, now), { kind: "none" });
  const started = evaluateLimit(rule, idle, minutes([6, 4.9, 4.8, 4.7, 4.6, 4.6]), fresh, now);
  assert.equal(started.kind, "start");
  assert.equal(started.kind === "start" && started.side, "low");
  assert.equal(started.kind === "start" && started.value, 4.6);
  assert.equal(started.kind === "start" && started.since.getTime(), now.getTime() - 5 * MINUTE);
});

test("ends only when back by the margin for five minutes", () => {
  const active: AlertState = { ...idle, activeSince: new Date(now.getTime() - 3_600_000), activeSide: "low", activeValue: 4.6 };
  // Back over 5 °C, but not over 5.5 °C.
  assert.deepEqual(evaluateLimit(rule, active, minutes([5.2, 5.3, 5.4, 5.4, 5.3, 5.4]), fresh, now), { kind: "none" });
  const ended = evaluateLimit(rule, active, minutes([4, 5.6, 5.7, 5.8, 5.8, 5.9]), fresh, now);
  assert.equal(ended.kind, "end");
});

test("upper limit", () => {
  const high = { metric: "CO2" as const, lowLimit: null, highLimit: 1200 };
  const started = evaluateLimit(high, idle, minutes([1250, 1300, 1310, 1320, 1330]), fresh, now);
  assert.equal(started.kind === "start" && started.side, "high");
  const active: AlertState = { ...idle, activeSince: now, activeSide: "high" };
  assert.deepEqual(evaluateLimit(high, active, minutes([1180, 1170, 1160, 1150, 1160]), fresh, now), { kind: "none" });
  assert.equal(evaluateLimit(high, active, minutes([1140, 1100, 1050, 1000, 990]), fresh, now).kind, "end");
});

test("pauses while there is no fresh data", () => {
  const stale = new Date(now.getTime() - 11 * MINUTE);
  assert.deepEqual(evaluateLimit(rule, idle, minutes([1, 1, 1, 1, 1, 1]), stale, now), { kind: "none" });
  const active: AlertState = { ...idle, activeSince: now, activeSide: "low" };
  assert.deepEqual(evaluateLimit(rule, active, minutes([9, 9, 9, 9, 9, 9]), null, now), { kind: "none" });
});

test("clears without a push when the active side's limit was removed", () => {
  const active: AlertState = { ...idle, activeSince: now, activeSide: "low" };
  assert.deepEqual(
    evaluateLimit({ ...rule, lowLimit: null, highLimit: 25 }, active, minutes([4, 4, 4, 4, 4]), fresh, now),
    { kind: "clear" },
  );
});

test("offline after the user's limit, back when a newer reading arrives", () => {
  const lastSeen = new Date(now.getTime() - 31 * MINUTE);
  assert.equal(evaluateOffline({ offlineMinutes: 30 }, idle, new Date(now.getTime() - 29 * MINUTE), now).kind, "none");
  const started = evaluateOffline({ offlineMinutes: 30 }, idle, lastSeen, now);
  assert.equal(started.kind === "start" && started.lastSeenAt?.getTime(), lastSeen.getTime());
  const active: AlertState = { ...idle, activeSince: lastSeen, activeSide: "offline", lastSeenAt: lastSeen };
  assert.equal(evaluateOffline({ offlineMinutes: 30 }, active, lastSeen, now).kind, "none");
  assert.equal(evaluateOffline({ offlineMinutes: 30 }, active, fresh, now).kind, "end");
  // Nothing in the lookback at all counts as offline too.
  assert.equal(evaluateOffline({ offlineMinutes: 30 }, idle, null, now).kind, "start");
});

test("battery: low for an hour with Ruuvi's cold-weather limits", () => {
  const fiveMin = 5 * MINUTE;
  const hour = (volts: number, temperature: number) =>
    Array.from({ length: 13 }, (_v, index) => ({ start: now.getTime() - (13 - index) * fiveMin, volts, temperature }));
  // 2.4 V is low at room temperature…
  assert.equal(evaluateBattery(idle, hour(2.4, 20)).kind, "start");
  // …but fine at −10 °C (limit 2.3 V) and 2.2 V is fine at −25 °C (limit 2.0 V).
  assert.equal(evaluateBattery(idle, hour(2.4, -10)).kind, "none");
  assert.equal(evaluateBattery(idle, hour(2.2, -25)).kind, "none");
  // Only half an hour low: not yet.
  assert.equal(evaluateBattery(idle, hour(2.4, 20).slice(-6)).kind, "none");
  // A new battery clears the alert without a push.
  const active: AlertState = { ...idle, activeSince: now, activeSide: "battery" };
  assert.deepEqual(evaluateBattery(active, hour(3.0, 20).slice(-3)), { kind: "clear" });
  assert.deepEqual(evaluateBattery(active, hour(2.6, 20)), { kind: "none" });
});
