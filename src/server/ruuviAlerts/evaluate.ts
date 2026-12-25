import {
  batteryLimitVolts,
  LIMIT_METRICS,
  type RuuviLimitMetric,
} from "@energyapp/shared/ruuviAlerts";

// The rules of the Ruuvi alerts (#63), without database access so they can be
// unit-tested. The check reads readings grouped into buckets (1 minute for the
// limits, 5 minutes for the battery) and decides what changes for each rule.

export type Bucket = { start: number; min: number; max: number; avg: number };
export type BatteryBucket = { start: number; volts: number; temperature: number | null };
export type AlertState = {
  activeSince: Date | null;
  activeSide: string | null;
  activeValue: number | null;
  lastSeenAt: Date | null;
};

export type Transition =
  | { kind: "none" }
  | { kind: "start"; side: "low" | "high" | "offline" | "battery"; since: Date; value: number | null; lastSeenAt?: Date | null }
  | { kind: "end"; value: number | null; at: Date }
  | { kind: "clear" };

const MINUTE = 60_000;
/** How long a value must be past the limit (or back) before an alert starts (or ends). */
export const HOLD_MS = 5 * MINUTE;
/** Limit alerts are paused when the newest reading is older than this. */
export const STALE_MS = 10 * MINUTE;
export const BATTERY_HOLD_MS = 60 * MINUTE;
export const BATTERY_RECOVERY_MS = 10 * MINUTE;
/** The battery has been changed when the voltage is this much over the limit. */
export const BATTERY_RECOVERY_VOLTS = 0.2;

/**
 * How long the predicate has held, from the newest bucket backwards. A missing
 * bucket or two (the sensor wasn't heard) doesn't break the run, a longer gap does.
 */
export const heldFor = <T extends { start: number }>(
  buckets: T[],
  holds: (bucket: T) => boolean,
  bucketMs: number,
  maxGapMs: number,
): { since: number; ms: number } | null => {
  const sorted = [...buckets].sort((left, right) => left.start - right.start);
  const last = sorted.at(-1);
  if (!last || !holds(last)) return null;
  let since = last.start;
  for (let index = sorted.length - 2; index >= 0; index--) {
    const bucket = sorted[index]!;
    if (since - (bucket.start + bucketMs) > maxGapMs || !holds(bucket)) break;
    since = bucket.start;
  }
  return { since, ms: last.start + bucketMs - since };
};

const latestOf = <T extends { start: number }>(buckets: T[]) =>
  buckets.reduce<T | undefined>((latest, bucket) => (!latest || bucket.start > latest.start ? bucket : latest), undefined);

export const evaluateLimit = (
  rule: { metric: RuuviLimitMetric; lowLimit: number | null; highLimit: number | null },
  state: AlertState,
  buckets: Bucket[],
  latestReadingAt: Date | null,
  now: Date,
): Transition => {
  // No fresh data: neither start nor end (the offline rule tells about that).
  if (!latestReadingAt || now.getTime() - latestReadingAt.getTime() > STALE_MS || buckets.length === 0) {
    return { kind: "none" };
  }
  const margin = LIMIT_METRICS[rule.metric].margin;
  const hold = (holds: (bucket: Bucket) => boolean) => {
    const run = heldFor(buckets, holds, MINUTE, 3 * MINUTE);
    return run && run.ms >= HOLD_MS ? run : null;
  };
  const latestValue = latestOf(buckets)!.avg;

  if (state.activeSince) {
    const back =
      state.activeSide === "low" && rule.lowLimit !== null
        ? hold((bucket) => bucket.min >= rule.lowLimit! + margin)
        : state.activeSide === "high" && rule.highLimit !== null
          ? hold((bucket) => bucket.max <= rule.highLimit! - margin)
          : null;
    if (back) return { kind: "end", value: latestValue, at: new Date(back.since) };
    // The limit on that side was removed: end without a push.
    if ((state.activeSide === "low" && rule.lowLimit === null) || (state.activeSide === "high" && rule.highLimit === null)) {
      return { kind: "clear" };
    }
    return { kind: "none" };
  }

  if (rule.lowLimit !== null) {
    const run = hold((bucket) => bucket.max < rule.lowLimit!);
    if (run) return { kind: "start", side: "low", since: new Date(run.since), value: latestValue };
  }
  if (rule.highLimit !== null) {
    const run = hold((bucket) => bucket.min > rule.highLimit!);
    if (run) return { kind: "start", side: "high", since: new Date(run.since), value: latestValue };
  }
  return { kind: "none" };
};

export const evaluateOffline = (
  rule: { offlineMinutes: number | null },
  state: AlertState,
  latestReadingAt: Date | null,
  now: Date,
): Transition => {
  if (state.activeSince) {
    // Back when a reading newer than the last one before the outage arrives.
    if (latestReadingAt && (!state.lastSeenAt || latestReadingAt > state.lastSeenAt)) {
      return { kind: "end", value: null, at: latestReadingAt };
    }
    return { kind: "none" };
  }
  const limitMs = (rule.offlineMinutes ?? 30) * MINUTE;
  if (!latestReadingAt || now.getTime() - latestReadingAt.getTime() > limitMs) {
    return {
      kind: "start",
      side: "offline",
      since: latestReadingAt ?? now,
      value: null,
      lastSeenAt: latestReadingAt,
    };
  }
  return { kind: "none" };
};

export const evaluateBattery = (state: AlertState, buckets: BatteryBucket[]): Transition => {
  if (buckets.length === 0) return { kind: "none" };
  const fiveMinutes = 5 * MINUTE;
  if (state.activeSince) {
    const changed = heldFor(
      buckets,
      (bucket) => bucket.volts >= batteryLimitVolts(bucket.temperature) + BATTERY_RECOVERY_VOLTS,
      fiveMinutes,
      15 * MINUTE,
    );
    // A new battery: clear without a push, so the next low period notifies again.
    return changed && changed.ms >= BATTERY_RECOVERY_MS ? { kind: "clear" } : { kind: "none" };
  }
  const low = heldFor(buckets, (bucket) => bucket.volts < batteryLimitVolts(bucket.temperature), fiveMinutes, 15 * MINUTE);
  if (low && low.ms >= BATTERY_HOLD_MS) {
    return { kind: "start", side: "battery", since: new Date(low.since), value: latestOf(buckets)!.volts };
  }
  return { kind: "none" };
};
