import { Cron } from "croner";

type ScheduleJob = {
  id: number;
  enable: boolean;
  timespec: string;
  calls: Array<{ method: string; params: Record<string, unknown> }>;
};

export type ScheduleViewEvent = {
  jobId: number;
  time: number;
  switchOn: boolean;
  automatic: boolean;
  timerStartedAt?: number;
};

export const roundTimerEndForDisplay = (timestamp: number): number =>
  Math.round(timestamp / 1000) * 1000;

export const describeDatedSchedule = (timespec: string): string | null => {
  const fields = /^(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+(\d{1,2})\s+\*$/.exec(timespec.trim());
  if (!fields) return null;

  const [, secondsText, minutesText, hoursText, dayText, monthText] = fields;
  const seconds = Number(secondsText);
  const minutes = Number(minutesText);
  const hours = Number(hoursText);
  const day = Number(dayText);
  const month = Number(monthText);
  if (seconds > 59 || minutes > 59 || hours > 23 || day < 1 || day > 31 || month < 1 || month > 12) return null;

  const time = `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
  return `${day}.${month}. klo ${time}${seconds ? `:${String(seconds).padStart(2, "0")}` : ""}`;
};

export const groupScheduleMarkers = (markers: Array<{ switchOn: boolean; label: string }>) => {
  const grouped: Array<{ switchOn: boolean; labels: string[] }> = [];
  for (const marker of markers) {
    const group = grouped.find((item) => item.switchOn === marker.switchOn);
    if (group) group.labels.push(marker.label);
    else grouped.push({ switchOn: marker.switchOn, labels: [marker.label] });
  }
  return grouped;
};

export const getScheduleView = (
  jobs: ScheduleJob[],
  switchId: number,
  now: Date,
  horizon: Date,
) => {
  const events: ScheduleViewEvent[] = [];
  const unsupportedJobs: ScheduleJob[] = [];
  const disabledJobs = jobs.filter((job) => !job.enable);
  const laterJobs: Array<{ jobId: number; time: number }> = [];

  for (const job of jobs.filter((item) => item.enable)) {
    const switchCalls = job.calls.filter(
      (call) =>
        call.method.toLowerCase() === "switch.set" &&
        call.params.id === switchId &&
        typeof call.params.on === "boolean",
    );
    const otherCalls = job.calls.filter(
      (call) =>
        !switchCalls.includes(call) &&
        !(call.method.toLowerCase() === "schedule.update" &&
          call.params.id === job.id &&
          call.params.enable === false),
    );
    if (switchCalls.length === 0 || otherCalls.length > 0) {
      unsupportedJobs.push(job);
      continue;
    }

    try {
      const cron = new Cron(job.timespec, { timezone: "Europe/Helsinki" });
      const oneShot = job.calls.some(
        (call) =>
          call.method.toLowerCase() === "schedule.update" &&
          call.params.id === job.id &&
          call.params.enable === false,
      );
      let next = cron.nextRun(now);
      if (next && next > horizon) {
        laterJobs.push({ jobId: job.id, time: next.getTime() });
      }
      let occurrences = 0;
      while (next && next <= horizon && occurrences < 200) {
        for (const call of switchCalls) {
          const switchOn = call.params.on as boolean;
          events.push({ jobId: job.id, time: next.getTime(), switchOn, automatic: false });
          const toggleAfter = call.params.toggle_after;
          if (typeof toggleAfter === "number" && Number.isFinite(toggleAfter) && toggleAfter > 0) {
            events.push({
              jobId: job.id,
              time: next.getTime() + toggleAfter * 1000,
              switchOn: !switchOn,
              automatic: true,
              timerStartedAt: next.getTime(),
            });
          }
        }
        occurrences++;
        if (oneShot) break;
        next = cron.nextRun(next);
      }
      if (next && next <= horizon && occurrences >= 200) {
        unsupportedJobs.push(job);
      }
    } catch {
      unsupportedJobs.push(job);
    }
  }

  events.sort((left, right) => left.time - right.time);
  return { events, disabledJobs, unsupportedJobs, laterJobs };
};

export const getOnPriceIntervalCoverage = (
  intervals: Array<{ start: number; end: number }>,
  switchOn: boolean,
  now: number,
  events: ScheduleViewEvent[],
  timerEnd: number | null,
): Array<"on" | "partial" | "off"> => {
  const manualEvents = events.filter((event) => !event.automatic);
  const transitions = events.filter((event) =>
    !event.automatic || event.timerStartedAt === undefined ||
    !manualEvents.some((manual) =>
      manual.time > event.timerStartedAt! && manual.time <= event.time,
    ),
  );
  if (
    timerEnd !== null && timerEnd > now &&
    !manualEvents.some((event) => event.time <= timerEnd)
  ) {
    transitions.push({ jobId: -1, time: timerEnd, switchOn: !switchOn, automatic: true });
  }
  transitions.sort((left, right) => left.time - right.time);

  let state = switchOn;
  let eventIndex = 0;
  return intervals.map(({ start, end }) => {
    const intervalStart = Math.max(start, now);
    while (eventIndex < transitions.length && transitions[eventIndex]!.time <= intervalStart) {
      state = transitions[eventIndex]!.switchOn;
      eventIndex++;
    }
    let hasOnTime = false;
    let hasOffTime = false;
    let cursor = intervalStart;
    while (eventIndex < transitions.length && transitions[eventIndex]!.time < end) {
      const eventTime = transitions[eventIndex]!.time;
      if (eventTime > cursor) {
        if (state) hasOnTime = true;
        else hasOffTime = true;
      }
      state = transitions[eventIndex]!.switchOn;
      cursor = Math.max(cursor, eventTime);
      eventIndex++;
    }
    if (end > cursor) {
      if (state) hasOnTime = true;
      else hasOffTime = true;
    }
    return hasOnTime ? (hasOffTime ? "partial" : "on") : "off";
  });
};

export const getOnPriceIntervals = (
  intervals: Array<{ start: number; end: number }>,
  switchOn: boolean,
  now: number,
  events: ScheduleViewEvent[],
  timerEnd: number | null,
): boolean[] =>
  getOnPriceIntervalCoverage(intervals, switchOn, now, events, timerEnd)
    .map((coverage) => coverage !== "off");

const stableValue = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  }
  return value;
};

export const getScheduleComparisonKey = (jobs: ScheduleJob[], switchId: number) => {
  if (jobs.length === 0) return null;

  const normalizedJobs: string[] = [];
  for (const job of jobs) {
    let hasSwitchCall = false;
    const calls: unknown[] = [];
    for (const call of job.calls) {
      const method = call.method.toLowerCase();
      if (method === "switch.set" && call.params.id === switchId && typeof call.params.on === "boolean") {
        hasSwitchCall = true;
        const { id: _id, ...params } = call.params;
        calls.push({ method, params: stableValue(params) });
      } else if (method === "schedule.update" && call.params.id === job.id && call.params.enable === false) {
        const { id: _id, ...params } = call.params;
        calls.push({ method, params: stableValue(params) });
      } else {
        return null;
      }
    }
    if (!hasSwitchCall) return null;
    normalizedJobs.push(JSON.stringify({ enabled: job.enable, timespec: job.timespec.trim().replace(/\s+/g, " ").toUpperCase(), calls }));
  }
  return JSON.stringify(normalizedJobs.sort());
};
export type ScheduledSelectionDevice = {
  jobs: ScheduleJob[];
  switchId: number | null;
  switchOn: boolean | null;
  timerEnd: number | null;
  error: string | null;
};

export type ScheduledSelection = {
  /** Slots that every device is fully on for, in the order given. */
  keys: string[];
  /** The devices are on at different times; only the common slots are in keys. */
  differs: boolean;
  /** A schedule repeats (not a one-time dated schedule); replacing turns it into one-time ones. */
  hasRecurring: boolean;
  /** A device switches after the last slot; replacing removes those switchings. */
  beyondSlots: boolean;
};

/**
 * Works out which price slots the devices' current Shelly schedules keep on, so the
 * schedule page can start from them. Returns null when a device's schedules can't be
 * read or interpreted: then nothing is pre-selected.
 */
export const getScheduledSelection = (
  devices: ScheduledSelectionDevice[],
  slots: Array<{ key: string; start: number; end: number }>,
  now: number,
): ScheduledSelection | null => {
  if (devices.length === 0 || slots.length === 0) return null;
  const lastEnd = slots[slots.length - 1]!.end;
  const horizon = new Date(Math.max(lastEnd, now) + 7 * 24 * 60 * 60 * 1000);

  const perDevice: boolean[][] = [];
  let hasRecurring = false;
  let beyondSlots = false;
  for (const device of devices) {
    if (device.error !== null || device.switchId === null || device.switchOn === null) return null;
    const view = getScheduleView(device.jobs, device.switchId, new Date(now), horizon);
    if (view.unsupportedJobs.length > 0) return null;
    if (device.jobs.some((job) => job.enable && describeDatedSchedule(job.timespec) === null)) {
      hasRecurring = true;
    }
    if (view.events.some((event) => event.time >= lastEnd) || view.laterJobs.length > 0) {
      beyondSlots = true;
    }
    const timerEnd = device.timerEnd === null ? null : roundTimerEndForDisplay(device.timerEnd);
    perDevice.push(
      getOnPriceIntervalCoverage(slots, device.switchOn, now, view.events, timerEnd)
        .map((coverage) => coverage === "on"),
    );
  }

  const keys = slots.filter((_slot, index) => perDevice.every((on) => on[index])).map((slot) => slot.key);
  const differs = perDevice.some((on) => on.some((value, index) => value !== perDevice[0]![index]));
  return { keys, differs, hasRecurring, beyondSlots };
};
