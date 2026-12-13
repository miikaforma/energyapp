import assert from "node:assert/strict";
import { describe, test } from "node:test";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import { isSyncDue, syncWindowStart } from "./datahubSchedule";

dayjs.extend(utc);
dayjs.extend(timezone);

const helsinki = (time: string) => dayjs.tz(time, "Europe/Helsinki");

describe("isSyncDue", () => {
  const interval = (hours: number) => ({ mode: "INTERVAL" as const, intervalHours: hours, times: [] });
  const times = (...list: string[]) => ({ mode: "TIMES" as const, intervalHours: 6, times: list });
  const at = (time: string) => helsinki(time).toDate();
  // A run in which every fetch worked.
  const ran = (time: string, changedAt: string | null = null) => ({ lastRunAt: at(time), lastSuccessAt: at(time), changedAt: changedAt ? at(changedAt) : null });
  const never = (changedAt: string | null = null) => ({ lastRunAt: null, lastSuccessAt: null, changedAt: changedAt ? at(changedAt) : null });

  test("off never runs, not even to retry", () => {
    assert.equal(isSyncDue({ mode: "OFF", intervalHours: 6, times: [] }, never(), dayjs()), false);
    assert.equal(isSyncDue({ mode: "OFF", intervalHours: 6, times: [] }, { lastRunAt: at("2026-12-14 08:00"), lastSuccessAt: null, changedAt: null }, helsinki("2026-12-14 12:00")), false);
  });

  test("an interval runs right away the first time, then after the interval (a tick early is fine)", () => {
    assert.equal(isSyncDue(interval(6), never(), helsinki("2026-12-14 12:00")), true);
    assert.equal(isSyncDue(interval(6), ran("2026-12-14 07:00"), helsinki("2026-12-14 12:00")), false);
    assert.equal(isSyncDue(interval(6), ran("2026-12-14 06:00:30"), helsinki("2026-12-14 12:00")), true);
    assert.equal(isSyncDue(interval(6), ran("2026-12-14 06:02"), helsinki("2026-12-14 12:00")), false);
  });

  test("fixed times run once after each time has passed", () => {
    const schedule = times("07:00", "13:00");
    assert.equal(isSyncDue(schedule, ran("2026-12-13 13:00"), helsinki("2026-12-14 07:00")), true);
    assert.equal(isSyncDue(schedule, ran("2026-12-14 07:00"), helsinki("2026-12-14 12:59")), false);
    assert.equal(isSyncDue(schedule, ran("2026-12-14 07:00"), helsinki("2026-12-14 13:00")), true);
    assert.equal(isSyncDue(schedule, ran("2026-12-13 13:00"), helsinki("2026-12-14 06:00")), false);
    assert.equal(isSyncDue(times(), never(), helsinki("2026-12-14 06:00")), false);
  });

  test("a new fixed-time schedule waits for its first time", () => {
    // Saved at 00:12 for 00:14: nothing at 00:13, the run at 00:14.
    assert.equal(isSyncDue(times("00:14"), never("2026-12-14 00:12"), helsinki("2026-12-14 00:13")), false);
    assert.equal(isSyncDue(times("00:14"), never("2026-12-14 00:12"), helsinki("2026-12-14 00:14")), true);
    // Switched from an interval: yesterday's 07:00 doesn't count either.
    assert.equal(isSyncDue(times("07:00"), ran("2026-12-13 05:00", "2026-12-14 06:00"), helsinki("2026-12-14 06:30")), false);
    assert.equal(isSyncDue(times("07:00"), ran("2026-12-13 05:00", "2026-12-14 06:00"), helsinki("2026-12-14 07:00")), true);
  });

  test("failed fetches are retried after 30 minutes, whatever the schedule", () => {
    const failed = (time: string, lastSuccess: string | null) => ({ lastRunAt: at(time), lastSuccessAt: lastSuccess ? at(lastSuccess) : null, changedAt: null });
    assert.equal(isSyncDue(interval(6), failed("2026-12-14 12:00", null), helsinki("2026-12-14 12:20")), false);
    assert.equal(isSyncDue(interval(6), failed("2026-12-14 12:00", null), helsinki("2026-12-14 12:30")), true);
    assert.equal(isSyncDue(times("07:00"), failed("2026-12-14 07:00", "2026-12-13 07:00"), helsinki("2026-12-14 07:30")), true);
  });
});

describe("syncWindowStart", () => {
  const now = helsinki("2026-12-14 12:00");
  const day = (start: dayjs.Dayjs) => start.tz("Europe/Helsinki").format("YYYY-MM-DD HH:mm");

  test("normally two days back, from the start of the day", () => {
    assert.equal(day(syncWindowStart(now, helsinki("2026-12-14 08:00").toDate(), null)), "2026-12-12 00:00");
  });

  test("goes back to the latest stored reading after an outage", () => {
    assert.equal(day(syncWindowStart(now, helsinki("2026-12-03 23:45").toDate(), null)), "2026-12-03 00:00");
  });

  test("goes back to the oldest reading that isn't final yet", () => {
    assert.equal(day(syncWindowStart(now, helsinki("2026-12-14 08:00").toDate(), helsinki("2026-11-28 10:00").toDate())), "2026-11-28 00:00");
  });

  test("never more than three months back, also for a new point", () => {
    assert.equal(day(syncWindowStart(now, helsinki("2026-01-01 00:00").toDate(), null)), "2026-09-14 00:00");
    assert.equal(day(syncWindowStart(now, null, null)), "2026-09-14 00:00");
  });
});
