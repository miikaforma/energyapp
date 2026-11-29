import assert from "node:assert/strict";
import test from "node:test";
import {
  buildShellyScheduleJobs,
  makeShellyScheduleOneShot,
} from "./shellySchedule";

const fixedNow = Date.parse("2026-11-29T00:00:00.000Z");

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
