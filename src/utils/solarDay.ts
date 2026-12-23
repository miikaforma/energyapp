import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

export const SOLAR_TZ = "Europe/Helsinki";

/** One 15-minute (or, after `toHours`, one-hour) interval of a day. Powers are mean W. */
export type SolarSlot = {
  time: Dayjs;
  pvf: number | null;
  cbase: number | null;
  actual: number | null;
  cloud: number | null;
  temp: number | null;
  ghi: number | null;
};

export type SolarDayData = {
  pvForecast: { time: string; powerW: number; cloudCover: number | null; temperature: number; ghi: number }[];
  cbase: { time: string; powerW: number }[];
  actual: { time: string; powerW: number }[];
};

export type SolarSeries = "pvf" | "cbase" | "actual";

/**
 * The Helsinki day `date` (YYYY-MM-DD) as 15-minute slots: 96, or 92/100 on
 * clock-change days. Times in `data` are interval starts. CBase is hourly, so
 * its value covers all four slots of its hour.
 */
export const buildSolarSlots = (date: string, data: SolarDayData | undefined): SolarSlot[] => {
  if (!data) return [];
  const pvf = new Map(data.pvForecast.map((r) => [dayjs(r.time).valueOf(), r]));
  const actual = new Map(data.actual.map((r) => [dayjs(r.time).valueOf(), r.powerW]));
  const cbase = new Map(data.cbase.map((r) => [dayjs(r.time).valueOf(), r.powerW]));
  const out: SolarSlot[] = [];
  const start = dayjs.tz(date, SOLAR_TZ).startOf("day");
  const end = dayjs.tz(start.add(36, "hour").format("YYYY-MM-DD"), SOLAR_TZ).startOf("day");
  // Step in UTC: adding minutes to a zoned time repeats or skips slots on clock-change days.
  for (let ms = start.valueOf(); ms < end.valueOf(); ms += 15 * 60_000) {
    const t = dayjs(ms).tz(SOLAR_TZ);
    const p = pvf.get(t.valueOf());
    out.push({
      time: t,
      pvf: p?.powerW ?? null,
      cbase: cbase.get(Math.floor(t.valueOf() / 3_600_000) * 3_600_000) ?? null,
      actual: actual.get(t.valueOf()) ?? null,
      cloud: p?.cloudCover ?? null,
      temp: p?.temperature ?? null,
      ghi: p?.ghi ?? null,
    });
  }
  return out;
};

const mean = (xs: (number | null)[]) => {
  const v = xs.filter((x): x is number => x != null);
  return v.length === 0 ? null : v.reduce((a, b) => a + b, 0) / v.length;
};

/** Mean values per hour from 15-minute slots. */
export const toHours = (slots: SolarSlot[]): SolarSlot[] => {
  const groups = new Map<number, SolarSlot[]>();
  for (const s of slots) {
    // Helsinki's offset is whole hours, so UTC hours are local hours, also the repeated one in October.
    const key = Math.floor(s.time.valueOf() / 3_600_000);
    groups.set(key, [...(groups.get(key) ?? []), s]);
  }
  return [...groups.values()].map((g) => ({
    time: g[0]!.time,
    pvf: mean(g.map((s) => s.pvf)),
    cbase: mean(g.map((s) => s.cbase)),
    actual: mean(g.map((s) => s.actual)),
    cloud: mean(g.map((s) => s.cloud)),
    temp: mean(g.map((s) => s.temp)),
    ghi: mean(g.map((s) => s.ghi)),
  }));
};

/** kWh from 15-minute mean powers (W × ¼ h); null when the series has no data. */
export const solarEnergy = (slots: SolarSlot[], series: SolarSeries): number | null => {
  const v = slots.map((s) => s[series]).filter((x): x is number => x != null);
  return v.length === 0 ? null : v.reduce((a, b) => a + b, 0) / 4000;
};

/** A forecast's difference from production in %, or null when production is too small to compare. */
export const forecastDiffPercent = (forecast: number | null, actual: number | null): number | null =>
  forecast == null || actual == null || actual <= 0.05 ? null : ((forecast - actual) / actual) * 100;

/** Slots that have ended by `now` (today's comparison only covers these). */
export const endedSlots = (slots: SolarSlot[], now: Dayjs): SolarSlot[] =>
  slots.filter((s) => !s.time.add(15, "minute").isAfter(now));

/** Daylight hours: any radiation, forecast or production. */
export const daylightHours = (slots: SolarSlot[]): SolarSlot[] =>
  toHours(slots).filter((h) => (h.ghi ?? 0) > 1 || (h.pvf ?? 0) > 1 || (h.actual ?? 0) > 1);
