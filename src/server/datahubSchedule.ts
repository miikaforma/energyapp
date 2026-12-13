import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

dayjs.extend(utc);
dayjs.extend(timezone);

// When a household's Datahub sync runs and what it fetches (#51). No database
// access here, so it can be unit-tested.

const TZ = "Europe/Helsinki";
export const TICK_MS = 60 * 1000;
/** A run may start this much early, so a tick just before the hour still counts. */
const SLACK_MS = TICK_MS;
/** A run whose fetches failed (logger down, expired login) is tried again this soon. */
export const RETRY_MS = 30 * 60 * 1000;

// Quality codes Datahub may still replace (estimates, temporary, missing). OK,
// REVISED, CALC and E56 are treated as final.
export const NON_FINAL_QUALITIES = ["NONE", "MISSING", "PMISSING", "UNCERTAIN", "EST", "E21"];
export const PRODUCT_TYPE = "8716867000030";

export type SyncSchedule = { mode: "OFF" | "INTERVAL" | "TIMES"; intervalHours: number; times: string[] };
export const DEFAULT_SCHEDULE: SyncSchedule = { mode: "INTERVAL", intervalHours: 6, times: [] };

/** The most recent scheduled time at or before `now`, in Helsinki time, or null. */
const lastScheduledTime = (times: string[], now: Dayjs): Dayjs | null => {
  const local = now.tz(TZ);
  let latest: Dayjs | null = null;
  for (const time of times) {
    const [hour, minute] = time.split(":").map(Number);
    if (hour === undefined || minute === undefined || Number.isNaN(hour) || Number.isNaN(minute)) continue;
    let at = local.hour(hour).minute(minute).second(0).millisecond(0);
    if (at.isAfter(local)) at = at.subtract(1, "day");
    if (!latest || at.isAfter(latest)) latest = at;
  }
  return latest;
};

export type SyncState = {
  lastRunAt: Date | null;
  /** The last run in which every fetch worked. */
  lastSuccessAt: Date | null;
  /** When the schedule was last saved (the row's updatedAt); null for the default schedule. */
  changedAt: Date | null;
};

/** Whether a household's sync should run now. */
export const isSyncDue = (schedule: SyncSchedule, { lastRunAt, lastSuccessAt, changedAt }: SyncState, now: Dayjs): boolean => {
  if (schedule.mode === "OFF") return false;

  // Failed fetches are retried soon, whatever the schedule.
  const lastRunFailed = lastRunAt !== null && (lastSuccessAt === null || lastSuccessAt < lastRunAt);
  if (lastRunFailed && now.valueOf() - lastRunAt.getTime() >= RETRY_MS - SLACK_MS) return true;

  if (schedule.mode === "INTERVAL") {
    // A household that has never run runs right away.
    return !lastRunAt || now.valueOf() - lastRunAt.getTime() >= Math.max(1, schedule.intervalHours) * 3_600_000 - SLACK_MS;
  }

  // Fixed times: a time that has passed since the last run, or since the
  // schedule was saved, so a new schedule waits for its first time.
  const scheduled = lastScheduledTime(schedule.times, now);
  if (!scheduled) return false;
  const since = Math.max(lastRunAt?.getTime() ?? 0, changedAt?.getTime() ?? 0);
  return since < scheduled.valueOf();
};

/**
 * Where a point's fetch window starts: the earliest of 2 days ago, its latest
 * stored reading (late deliveries, outages) and its oldest non-final reading
 * of the last 31 days, at the start of that day in Helsinki time. Never more
 * than 3 months back; a point without readings starts 3 months back.
 */
export const syncWindowStart = (now: Dayjs, latestReading: Date | null, oldestNonFinal: Date | null): Dayjs => {
  const local = now.tz(TZ);
  const floor = local.subtract(3, "month").startOf("day");
  if (!latestReading) return floor;
  let start = local.subtract(2, "day");
  for (const candidate of [latestReading, oldestNonFinal]) {
    if (candidate && dayjs(candidate).isBefore(start)) start = dayjs(candidate).tz(TZ);
  }
  start = start.startOf("day");
  return start.isBefore(floor) ? floor : start;
};
