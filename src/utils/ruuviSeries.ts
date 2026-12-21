import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

// Turns Ruuvi rows (the downsampled tables, and the latest raw reading) into
// per-metric series for the device page views.

export type MetricKey = "temperature" | "humidity" | "pressure" | "co2" | "pm2_5" | "voc" | "battery";
export type Metric = { key: MetricKey; name: string; unit: string; color: string; decimals: number };

export const RUUVI_METRICS: Metric[] = [
  { key: "temperature", name: "Lämpötila", unit: "°C", color: "#fb923c", decimals: 1 },
  { key: "humidity", name: "Kosteus", unit: "%", color: "#38bdf8", decimals: 0 },
  { key: "pressure", name: "Ilmanpaine", unit: "hPa", color: "#a78bfa", decimals: 0 },
  { key: "co2", name: "CO₂", unit: "ppm", color: "#4ade80", decimals: 0 },
  { key: "pm2_5", name: "PM2.5", unit: "µg/m³", color: "#f472b6", decimals: 1 },
  { key: "voc", name: "VOC", unit: "", color: "#facc15", decimals: 0 },
  { key: "battery", name: "Paristo", unit: "V", color: "#94a3b8", decimals: 2 },
];

export type Point = { time: Dayjs; avg: number | null; min: number | null; max: number | null };
export type RuuviSeries = Record<MetricKey, Point[]>;
export type RuuviLatest = Partial<Record<MetricKey, number | null>> & { time?: Dayjs };

type Row = Record<string, unknown>;

const num = (v: unknown): number | null => {
  if (v == null) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Downsampled rows (avg_/min_/max_ columns) → one series per metric. Pressure Pa → hPa. */
export const toRuuviSeries = (rows: Row[]): RuuviSeries => {
  const pick = (name: string, column = name, scale = 1) =>
    rows.map((r) => {
      const s = (v: unknown) => {
        const n = num(v);
        return n === null ? null : n * scale;
      };
      return {
        time: dayjs(r.time as Date),
        avg: s(r[`avg_${column}`]),
        min: s(r[`min_${column}`] ?? r[`avg_${column}`]),
        max: s(r[`max_${column}`] ?? r[`avg_${column}`]),
      };
    });
  return {
    temperature: pick("temperature"),
    humidity: pick("humidity"),
    pressure: pick("pressure", "pressure", 0.01),
    co2: pick("co2"),
    pm2_5: pick("pm2_5"),
    voc: pick("voc"),
    battery: pick("battery", "battery_voltage"),
  };
};

/** The latest raw reading (ruuvi_measurements row) → current values. */
export const toRuuviLatest = (raw: Row | null | undefined): RuuviLatest => {
  if (!raw) return {};
  const pressure = num(raw.pressure);
  return {
    time: raw.time ? dayjs(raw.time as Date) : undefined,
    temperature: num(raw.temperature),
    humidity: num(raw.humidity),
    pressure: pressure === null ? null : pressure / 100,
    co2: num(raw.co2),
    pm2_5: num(raw.pm2_5),
    voc: num(raw.voc),
    battery: num(raw.battery_voltage),
  };
};

/** Only the metrics this sensor measures (a RuuviTag has no CO₂). */
export const measuredMetrics = (series: RuuviSeries, latest: RuuviLatest) =>
  RUUVI_METRICS.filter((m) => series[m.key].some((p) => p.avg !== null) || latest[m.key] != null);

export const formatMetric = (m: Metric, v: number | null | undefined) =>
  v == null
    ? "–"
    : `${v.toLocaleString("fi-FI", { minimumFractionDigits: m.decimals, maximumFractionDigits: m.decimals })}${m.unit ? ` ${m.unit}` : ""}`;

export type PointStats = { min: number; max: number; avg: number; minAt?: Dayjs; maxAt?: Dayjs };

/** Lowest (of the minimums), highest (of the maximums) and average (of the averages). */
export const pointStats = (points: Point[]): PointStats | undefined => {
  let min: Point | undefined;
  let max: Point | undefined;
  let sum = 0;
  let count = 0;
  for (const p of points) {
    if (p.avg !== null) {
      sum += p.avg;
      count++;
    }
    if (p.min !== null && (!min || p.min < min.min!)) min = p;
    if (p.max !== null && (!max || p.max > max.max!)) max = p;
  }
  if (count === 0 || !min || !max) return undefined;
  return { min: min.min!, max: max.max!, avg: sum / count, minAt: min.time, maxAt: max.time };
};

/** Points grouped into Helsinki days, newest day first. */
export const byHelsinkiDay = (points: Point[]) => {
  const days = new Map<string, Point[]>();
  for (const p of points) {
    const key = p.time.tz("Europe/Helsinki").format("YYYY-MM-DD");
    const list = days.get(key);
    if (list) list.push(p);
    else days.set(key, [p]);
  }
  return [...days.entries()]
    .map(([day, dayPoints]) => ({ day, points: dayPoints, stats: pointStats(dayPoints) }))
    .filter((d): d is { day: string; points: Point[]; stats: PointStats } => d.stats !== undefined)
    .reverse();
};

/** Minutes since the latest reading after which a sensor counts as not reporting. */
export const RUUVI_STALE_MINUTES = 15;

/** The last measured value of each metric in a series: "now" when looking at the past. */
export const latestFromSeries = (series: RuuviSeries): RuuviLatest => {
  const latest: RuuviLatest = {};
  for (const key of Object.keys(series) as MetricKey[]) {
    const last = [...series[key]].reverse().find((p) => p.avg != null);
    if (!last) continue;
    latest[key] = last.avg;
    if (!latest.time || last.time.isAfter(latest.time)) latest.time = last.time;
  }
  return latest;
};
