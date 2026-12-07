import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

const HELSINKI_TIMEZONE = "Europe/Helsinki";
const WEEKDAYS = ["su", "ma", "ti", "ke", "to", "pe", "la"];
export const SLOT_DURATION_MS = 15 * 60 * 1000;

export type SlotRun<T> = {
  start: number;
  end: number;
  items: T[];
};

/**
 * Groups items into runs of back-to-back slots. A new run starts when there is
 * a gap between slots or when `sameRun` says two neighbouring items differ.
 */
export function groupSlotRuns<T>(
  items: T[],
  getStart: (item: T) => number,
  sameRun: (previous: T, item: T) => boolean = () => true,
  durationMs = SLOT_DURATION_MS,
): SlotRun<T>[] {
  const sorted = [...items].sort((first, second) => getStart(first) - getStart(second));
  const runs: SlotRun<T>[] = [];
  for (const item of sorted) {
    const start = getStart(item);
    const current = runs.at(-1);
    if (current && current.end === start && sameRun(current.items.at(-1)!, item)) {
      current.items.push(item);
      current.end = start + durationMs;
    } else {
      runs.push({ start, end: start + durationMs, items: [item] });
    }
  }
  return runs;
}

/** Colour for a total price (energy + transfer + tax), same as "Sähkön hinta". */
export const getTotalPriceColor = (price: number) =>
  price < 15 ? "green" : price < 20 ? "yellow" : price < 30 ? "orange" : "red";

export const formatPrice = (price: number) =>
  `${price.toLocaleString("fi-FI", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} c/kWh`;

export const formatDuration = (durationMs: number) => {
  const totalMinutes = Math.round(durationMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  return minutes === 0 ? `${hours} h` : `${hours} h ${minutes} min`;
};

export const getHelsinkiDay = (timestamp: number) =>
  dayjs(timestamp).tz(HELSINKI_TIMEZONE).format("YYYY-MM-DD");

/** "Tänään", "Huomenna ti 8.12." or "ke 9.12." for a YYYY-MM-DD Helsinki date. */
export const formatDayLabel = (day: string, today: string) => {
  const date = dayjs.tz(day, HELSINKI_TIMEZONE);
  if (day === today) return "Tänään";
  const weekdayAndDate = `${WEEKDAYS[date.day()]} ${date.format("D.M.")}`;
  if (day === dayjs.tz(today, HELSINKI_TIMEZONE).add(1, "day").format("YYYY-MM-DD")) {
    return `Huomenna ${weekdayAndDate}`;
  }
  if (day === dayjs.tz(today, HELSINKI_TIMEZONE).subtract(1, "day").format("YYYY-MM-DD")) {
    return `Eilen ${weekdayAndDate}`;
  }
  return weekdayAndDate;
};

/** "22:00–01:00"; the end gets a date only when the range is a day or longer. */
export const formatTimeRange = (start: number, end: number) => {
  const startTime = dayjs(start).tz(HELSINKI_TIMEZONE);
  const endTime = dayjs(end).tz(HELSINKI_TIMEZONE);
  const endLabel = end - start >= 24 * 60 * 60 * 1000
    ? endTime.format("D.M. HH:mm")
    : endTime.format("HH:mm");
  return `${startTime.format("HH:mm")}–${endLabel}`;
};

export const averagePrice = (items: Array<{ price: number }>) =>
  items.length === 0
    ? null
    : items.reduce((total, item) => total + item.price, 0) / items.length;
