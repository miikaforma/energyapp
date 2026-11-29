import { TRPCError } from "@trpc/server";
import dayjs from "dayjs";
import timezone from "dayjs/plugin/timezone";
import utc from "dayjs/plugin/utc";

dayjs.extend(utc);
dayjs.extend(timezone);

const HELSINKI_TIMEZONE = "Europe/Helsinki";
const SLOT_DURATION_MS = 15 * 60 * 1000;

export type ShellyScheduleJob = {
  id: number;
  enable: boolean;
  timespec: string;
  calls: Array<{ method: string; params: Record<string, unknown> }>;
};

export type ShellyScheduleEvent = {
  timespec: string;
  time: string;
  switchOn: boolean;
};

export type ShellySchedulePlan = {
  jobs: ShellyScheduleJob[];
  events: ShellyScheduleEvent[];
};

const invalidSlots = (message: string): never => {
  throw new TRPCError({ code: "BAD_REQUEST", message });
};

const isAmbiguousLocalTime = (timestamp: number) => {
  const localTime = dayjs(timestamp).tz(HELSINKI_TIMEZONE);
  const localMinute = localTime.format("YYYY-MM-DD HH:mm");
  return [-60, 60].some(
    (offsetMinutes) =>
      dayjs(timestamp + offsetMinutes * 60 * 1000)
        .tz(HELSINKI_TIMEZONE)
        .format("YYYY-MM-DD HH:mm") === localMinute,
  );
};

const toTimespec = (timestamp: number) => {
  const localTime = dayjs(timestamp).tz(HELSINKI_TIMEZONE);
  if (!localTime.isValid() || isAmbiguousLocalTime(timestamp)) {
    invalidSlots(
      "Schedule events cannot fall in an ambiguous daylight-saving hour.",
    );
  }

  const timespec = `0 ${localTime.minute()} ${localTime.hour()} ${localTime.date()} ${localTime.month() + 1} *`;
  const fields = timespec.split(" ");
  if (
    fields.length !== 6 ||
    fields[5] !== "*" ||
    Number(fields[3]) < 1 ||
    Number(fields[3]) > 31 ||
    Number(fields[4]) < 1 ||
    Number(fields[4]) > 12
  ) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Generated Shelly schedule has an invalid timespec.",
    });
  }

  return { timespec, localTime };
};

export const buildShellyScheduleJobs = (
  selectedSlots: string[],
  switchId: number,
  now = Date.now(),
): ShellySchedulePlan => {
  if (selectedSlots.length === 0) {
    invalidSlots("Select at least one future interval.");
  }

  const parsedSlots = selectedSlots.map((slot) => Date.parse(slot));
  if (parsedSlots.some((slot) => !Number.isFinite(slot))) {
    invalidSlots("Selected intervals must contain valid timestamps.");
  }

  const slots = [...new Set(parsedSlots)].sort((left, right) => left - right);
  if (slots.length !== selectedSlots.length) {
    invalidSlots("Duplicate time intervals are not allowed.");
  }

  for (const slot of slots) {
    const localTime = dayjs(slot).tz(HELSINKI_TIMEZONE);
    if (
      !localTime.isValid() ||
      localTime.minute() % 15 !== 0 ||
      localTime.second() !== 0 ||
      localTime.millisecond() !== 0 ||
      slot <= now ||
      isAmbiguousLocalTime(slot)
    ) {
      invalidSlots(
        "Selected intervals must be unambiguous future quarter-hour slots.",
      );
    }
  }

  const runs: Array<{ start: number; end: number }> = [];
  let runStart = slots[0]!;
  let previousSlot = slots[0]!;

  const addRun = (start: number, last: number) => {
    runs.push({ start, end: last + SLOT_DURATION_MS });
  };

  for (const slot of slots.slice(1)) {
    if (slot !== previousSlot + SLOT_DURATION_MS) {
      addRun(runStart, previousSlot);
      runStart = slot;
    }
    previousSlot = slot;
  }
  addRun(runStart, previousSlot);

  const events: ShellyScheduleEvent[] = [];
  const jobs = runs.map(({ start, end }) => {
    const { timespec, localTime } = toTimespec(start);
    const endTime = dayjs(end).tz(HELSINKI_TIMEZONE);
    const autoOffSeconds = (end - start) / 1000;
    if (!endTime.isValid() || autoOffSeconds <= 0) {
      invalidSlots("Selected intervals must form valid positive time ranges.");
    }

    events.push({
      timespec,
      time: localTime.format("YYYY-MM-DD HH:mm"),
      switchOn: true,
    });
    events.push({
      timespec: `${timespec}:off`,
      time: endTime.format("YYYY-MM-DD HH:mm"),
      switchOn: false,
    });

    return {
      id: 0,
      enable: true,
      timespec,
      calls: [
        {
          method: "Switch.Set",
          params: { id: switchId, on: true, toggle_after: autoOffSeconds },
        },
      ],
    };
  });

  events.sort((left, right) => left.time.localeCompare(right.time));

  return {
    events,
    jobs,
  };
};

export const makeShellyScheduleOneShot = (
  job: ShellyScheduleJob,
  id: number,
): ShellyScheduleJob => ({
  ...job,
  id,
  calls: [
    ...job.calls,
    {
      method: "Schedule.Update",
      params: { id, enable: false },
    },
  ],
});
