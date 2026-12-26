import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import {
  NOT_IN_USE_DAYS,
  PRICES_DUE_HOUR,
  REMINDER_DAYS,
  SOLAR_DAYTIME,
  type DataSourceRule,
} from "@energyapp/shared/dataSources";

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = "Europe/Helsinki";
const DAY_MS = 24 * 3600 * 1000;

export type SourceState = { staleSince: Date | null; notifiedAt: Date | null };

export type Transition =
  | { kind: "none" }
  | { kind: "stale" }
  | { kind: "remind" }
  | { kind: "recovered" }
  /** Not in use (no data for a month) and not stale: nothing to watch. */
  | { kind: "unused" };

/** Whether the newest data is too old right now; null when the rule doesn't apply now. */
export const isStale = (rule: DataSourceRule, newest: Date | null, now: Date, newestPower: number | null = null): boolean | null => {
  if (rule.kind === "prices") {
    const local = dayjs(now).tz(TZ);
    // Before 15:00 today's prices must be there, from 15:00 also tomorrow's.
    const needed = local.hour() >= PRICES_DUE_HOUR ? local.add(1, "day").startOf("day") : local.startOf("day");
    // The day's last price starts at 23:00 (hourly) or 23:45 (15 min).
    const lastOfDay = needed.add(23, "hour");
    return newest === null || newest.getTime() < lastOfDay.valueOf();
  }
  // Stopped in the middle of production: an outage whatever the season or hour.
  if (
    rule.whileProducingMinutes !== undefined &&
    newest !== null &&
    newestPower !== null &&
    newestPower > 0 &&
    now.getTime() - newest.getTime() > rule.whileProducingMinutes * 60_000
  ) {
    return true;
  }
  const old = newest === null || now.getTime() - newest.getTime() > rule.minutes * 60_000;
  const local = dayjs(now).tz(TZ);
  const month = local.month() + 1;
  const inSeason = !rule.months || (month >= rule.months[0] && month <= rule.months[1]);
  const daytime = !rule.daytimeOnly || (local.hour() >= SOLAR_DAYTIME.from && local.hour() < SOLAR_DAYTIME.to);
  // When no data is expected (night, winter): never starts an outage, but fresh data still ends one.
  if (!inSeason || !daytime) return old ? null : false;
  return old;
};

export const evaluateSource = (
  rule: DataSourceRule,
  newest: Date | null,
  state: SourceState,
  now: Date,
  newestPower: number | null = null,
): Transition => {
  const inUse = newest !== null && now.getTime() - newest.getTime() <= NOT_IN_USE_DAYS * DAY_MS;
  // Prices are always expected; other sources only once they have delivered recently.
  if (!inUse && rule.kind !== "prices" && state.staleSince === null) return { kind: "unused" };

  const stale = isStale(rule, newest, now, newestPower);
  if (state.staleSince === null) return stale === true ? { kind: "stale" } : { kind: "none" };
  if (stale === false) return { kind: "recovered" };

  const remindedLongEnough = now.getTime() - state.staleSince.getTime() <= (REMINDER_DAYS + 0.5) * DAY_MS;
  const due = state.notifiedAt === null || now.getTime() - state.notifiedAt.getTime() >= DAY_MS;
  return due && remindedLongEnough ? { kind: "remind" } : { kind: "none" };
};
