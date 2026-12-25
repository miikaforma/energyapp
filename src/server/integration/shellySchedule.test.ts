import assert from "node:assert/strict";
import test from "node:test";
import { describeDatedSchedule, getOnPriceIntervalCoverage, getScheduledSelection, getOnPriceIntervals, getScheduleComparisonKey, getScheduleView, groupScheduleMarkers, roundTimerEndForDisplay } from "../../utils/shellyScheduleView";
import {
  buildShellyScheduleJobs,
  makeShellyScheduleOneShot,
} from "./shellySchedule";

const fixedNow = Date.parse("2026-11-29T00:00:00.000Z");

test("describes a disabled dated schedule without guessing complex rules", () => {
  assert.equal(describeDatedSchedule("0 0 22 29 11 *"), "29.11. klo 22:00");
  assert.equal(describeDatedSchedule("5 3 9 1 1 *"), "1.1. klo 09:03:05");
  assert.equal(describeDatedSchedule("0 0 22 * * MON-FRI"), null);
  assert.equal(describeDatedSchedule("0 99 22 29 11 *"), null);
});

test("rounds timer end to the nearest second for display", () => {
  assert.equal(roundTimerEndForDisplay(1795993199930), 1795993200000);
  assert.equal(roundTimerEndForDisplay(1795993185123), 1795993185000);
  assert.equal(roundTimerEndForDisplay(1795993185999), 1795993186000);
});

test("schedule comparison ignores device and job IDs but preserves schedule semantics", () => {
  const job = { id: 1, enable: true, timespec: "0 0 22 * * SUN", calls: [
    { method: "Switch.Set", params: { id: 0, on: true, toggle_after: 13500 } },
    { method: "Schedule.Update", params: { id: 1, enable: false } },
  ] };
  const equivalent = { ...job, id: 9, timespec: "0 0 22 * * sun", calls: [
    { method: "switch.set", params: { toggle_after: 13500, on: true, id: 2 } },
    { method: "schedule.update", params: { enable: false, id: 9 } },
  ] };
  const key = getScheduleComparisonKey([job], 0);
  assert.ok(key);
  assert.equal(key, getScheduleComparisonKey([equivalent], 2));
  assert.notEqual(key, getScheduleComparisonKey([{ ...equivalent, timespec: "0 0 22 * * MON" }], 2));
  assert.notEqual(key, getScheduleComparisonKey([{ ...equivalent, calls: [{ method: "switch.set", params: { id: 2, on: true, toggle_after: 3600 } }] }], 2));
  assert.equal(
    getScheduleComparisonKey([{ ...job, enable: false }], 0),
    getScheduleComparisonKey([{ ...equivalent, enable: false }], 2),
  );
  assert.notEqual(key, getScheduleComparisonKey([{ ...job, enable: false }], 0));
  assert.equal(
    getScheduleComparisonKey([job, { ...job, id: 2, enable: false, calls: [{ method: "Switch.Set", params: { id: 0, on: false } }] }], 0),
    getScheduleComparisonKey([equivalent, { id: 10, enable: false, timespec: job.timespec, calls: [{ method: "switch.set", params: { id: 2, on: false } }] }], 2),
  );
  assert.equal(getScheduleComparisonKey([{ ...job, calls: [{ method: "Script.Start", params: { id: 0 } }] }], 0), null);
  assert.equal(getScheduleComparisonKey([], 0), null);
});

test("highlights all intervals with predicted on time and stops at the off boundary", () => {
  const intervals = Array.from({ length: 5 }, (_, index) => ({ start: index * 15, end: (index + 1) * 15 }));
  const events = [
    { jobId: 1, time: 15, switchOn: true, automatic: false },
    { jobId: 2, time: 60, switchOn: false, automatic: false },
  ];
  assert.deepEqual(getOnPriceIntervals(intervals, false, 0, events, null), [false, true, true, true, false]);
  assert.deepEqual(getOnPriceIntervals(intervals, true, 0, [], 30), [true, true, false, false, false]);
  assert.deepEqual(getOnPriceIntervals(intervals, false, 0, [{ jobId: 1, time: 5, switchOn: true, automatic: false }, { jobId: 2, time: 20, switchOn: false, automatic: false }], null), [true, true, false, false, false]);
});

test("distinguishes a partial timer-ending interval from a full on interval", () => {
  const intervals = [
    { start: 0, end: 15 },
    { start: 15, end: 30 },
    { start: 30, end: 45 },
  ];
  assert.deepEqual(getOnPriceIntervalCoverage(intervals, true, 0, [], 29), ["on", "partial", "off"]);
  assert.deepEqual(getOnPriceIntervalCoverage(intervals, true, 0, [], 15), ["on", "off", "off"]);
  assert.deepEqual(getOnPriceIntervalCoverage(intervals, false, 0, [{ jobId: 1, time: 20, switchOn: true, automatic: false }], null), ["off", "partial", "on"]);
});

test("groups same-direction schedule markers without losing device timer details", () => {
  assert.deepEqual(groupScheduleMarkers([
    { switchOn: false, label: "Device A: 00:45" },
    { switchOn: false, label: "Device B: 00:59" },
    { switchOn: true, label: "Scheduled: 00:50" },
  ]), [
    { switchOn: false, labels: ["Device A: 00:45", "Device B: 00:59"] },
    { switchOn: true, labels: ["Scheduled: 00:50"] },
  ]);
});

test("a later scheduled action supersedes a pending automatic timer", () => {
  const intervals = Array.from({ length: 4 }, (_, index) => ({ start: index * 15, end: (index + 1) * 15 }));
  const events = [
    { jobId: 1, time: 10, switchOn: true, automatic: false },
    { jobId: 1, time: 40, switchOn: false, automatic: true, timerStartedAt: 10 },
    { jobId: 2, time: 30, switchOn: true, automatic: false },
  ];
  assert.deepEqual(getOnPriceIntervals(intervals, false, 0, events, null), [true, true, true, true]);
});

test("schedule view shows timed reversals, separate switches and unsupported jobs", () => {
  const jobs = [
    { id: 1, enable: true, timespec: "0 0 22 * * SUN", calls: [{ method: "Switch.Set", params: { id: 0, on: true, toggle_after: 13500 } }] },
    { id: 2, enable: true, timespec: "0 0 8 * * MON", calls: [{ method: "switch.set", params: { id: 0, on: false } }] },
    { id: 3, enable: false, timespec: "0 0 8 * * *", calls: [{ method: "Switch.Set", params: { id: 0, on: true } }] },
    { id: 4, enable: true, timespec: "not a cron", calls: [{ method: "Switch.Set", params: { id: 0, on: true } }] },
  ];
  const view = getScheduleView(jobs, 0, new Date("2026-11-29T00:00:00Z"), new Date("2026-11-30T23:59:59Z"));
  assert.deepEqual(view.events.map((event) => [new Date(event.time).toISOString(), event.switchOn, event.automatic]), [
    ["2026-11-29T20:00:00.000Z", true, false],
    ["2026-11-29T23:45:00.000Z", false, true],
    ["2026-11-30T06:00:00.000Z", false, false],
  ]);
  assert.deepEqual(view.disabledJobs.map((job) => job.id), [3]);
  assert.deepEqual(view.unsupportedJobs.map((job) => job.id), [4]);
});

test("schedule view does not project self-disabling schedules more than once", () => {
  const view = getScheduleView([{ id: 5, enable: true, timespec: "0 0 8 * * *", calls: [
    { method: "Switch.Set", params: { id: 0, on: true } },
    { method: "Schedule.Update", params: { id: 5, enable: false } },
  ] }], 0, new Date("2026-11-29T00:00:00Z"), new Date("2026-12-03T00:00:00Z"));
  assert.equal(view.events.length, 1);
});

const quarterHourSlots = (start: string, count: number) =>
  Array.from({ length: count }, (_, index) =>
    new Date(Date.parse(start) + index * 15 * 60 * 1000).toISOString(),
  );

test("builds a six-field Sunday timespec with a wildcard weekday", () => {
  const plan = buildShellyScheduleJobs(
    ["2026-11-29T17:45:00.000Z"],
    0,
    fixedNow,
  );

  assert.deepEqual(
    plan.jobs.map((job) => job.timespec),
    ["0 45 19 29 11 *"],
  );
  assert.deepEqual(
    plan.events.map((event) => event.switchOn),
    [true, false],
  );
});

test("makes a created schedule disable itself after its selected event", () => {
  const plan = buildShellyScheduleJobs(
    ["2026-11-29T17:45:00.000Z"],
    0,
    fixedNow,
  );

  const oneShot = makeShellyScheduleOneShot(plan.jobs[0]!, 42);

  assert.equal(oneShot.id, 42);
  assert.deepEqual(oneShot.calls.at(-1), {
    method: "Schedule.Update",
    params: { id: 42, enable: false },
  });
  assert.equal(oneShot.calls[0]?.method, "Switch.Set");
});

test("uses one existing job for a run that crosses midnight", () => {
  const plan = buildShellyScheduleJobs(
    quarterHourSlots("2026-11-29T20:00:00.000Z", 16),
    2,
    fixedNow,
  );

  assert.equal(plan.jobs.length, 1);
  assert.equal(plan.jobs[0]?.calls[0]?.params.toggle_after, 4 * 60 * 60);
  assert.deepEqual(
    plan.events.map(({ time, switchOn }) => ({ time, switchOn })),
    [
      { time: "2026-11-29 22:00", switchOn: true },
      { time: "2026-11-30 02:00", switchOn: false },
    ],
  );
  assert.ok(plan.jobs.every((job) => job.calls[0]?.params.id === 2));
});

test("rejects duplicate and non-quarter-hour intervals before creating jobs", () => {
  const slot = "2026-11-29T17:45:00.000Z";
  assert.throws(() => buildShellyScheduleJobs([slot, slot], 0, fixedNow));
  assert.throws(() =>
    buildShellyScheduleJobs(["2026-11-29T17:46:00.000Z"], 0, fixedNow),
  );
});

test("rejects a repeated daylight-saving local time", () => {
  assert.throws(() =>
    buildShellyScheduleJobs(["2026-10-25T00:15:00.000Z"], 0, fixedNow),
  );
});

const QUARTER = 15 * 60 * 1000;
const slotsFrom = (startIso: string, count: number) =>
  Array.from({ length: count }, (_, index) => {
    const start = Date.parse(startIso) + index * QUARTER;
    return { key: new Date(start).toISOString(), start, end: start + QUARTER };
  });
const deviceFor = (keys: string[], switchId = 0) => ({
  jobs: buildShellyScheduleJobs(keys, switchId, fixedNow).jobs
    .map((job, index) => makeShellyScheduleOneShot(job, index + 1)),
  switchId,
  switchOn: false,
  timerEnd: null,
  error: null,
});

test("pre-selects exactly the slots an applied schedule keeps on", () => {
  // 20:00–24:00 Helsinki on 29.11. (UTC+2), 16 quarters.
  const slots = slotsFrom("2026-11-29T18:00:00.000Z", 16);
  const chosen = [...slots.slice(2, 6), ...slots.slice(10, 12)].map((slot) => slot.key);
  const selection = getScheduledSelection([deviceFor(chosen)], slots, fixedNow);
  assert.deepEqual(selection, { keys: chosen, differs: false, hasRecurring: false, beyondSlots: false });
});

test("keeps only the common slots when devices differ", () => {
  const slots = slotsFrom("2026-11-29T18:00:00.000Z", 8);
  const first = slots.slice(0, 4).map((slot) => slot.key);
  const second = slots.slice(2, 6).map((slot) => slot.key);
  const selection = getScheduledSelection([deviceFor(first), deviceFor(second, 1)], slots, fixedNow);
  assert.deepEqual(selection?.keys, slots.slice(2, 4).map((slot) => slot.key));
  assert.equal(selection?.differs, true);
});

test("flags recurring schedules and switchings after the last slot", () => {
  const slots = slotsFrom("2026-11-29T18:00:00.000Z", 4);
  const recurring = {
    jobs: [{ id: 1, enable: true, timespec: "0 0 20 * * *", calls: [
      { method: "Switch.Set", params: { id: 0, on: true, toggle_after: 1800 } },
    ] }],
    switchId: 0,
    switchOn: false,
    timerEnd: null,
    error: null,
  };
  const selection = getScheduledSelection([recurring], slots, fixedNow);
  assert.deepEqual(selection?.keys, slots.slice(0, 2).map((slot) => slot.key));
  assert.equal(selection?.hasRecurring, true);
  assert.equal(selection?.beyondSlots, true);
});

test("pre-selects nothing when a device can't be read or interpreted", () => {
  const slots = slotsFrom("2026-11-29T18:00:00.000Z", 4);
  const ok = deviceFor([slots[0]!.key]);
  assert.equal(getScheduledSelection([ok, { ...ok, error: "timeout" }], slots, fixedNow), null);
  const odd = { ...ok, jobs: [{ id: 1, enable: true, timespec: "0 0 20 * * *", calls: [{ method: "Script.Start", params: { id: 1 } }] }] };
  assert.equal(getScheduledSelection([odd], slots, fixedNow), null);
});
