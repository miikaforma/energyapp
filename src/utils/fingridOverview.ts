import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import {
  FingridEvents,
  FingridHourEnergyEvents,
  FingridRealTimeEvents,
} from "@energyapp/shared/constants";

dayjs.extend(utc);
dayjs.extend(timezone);

/** A Fingrid value as the app reads it (latest values and time series alike). */
export type FingridRow = { dataset_id: number; start_time: Date | string; value: number };

export type ProductionSource = { key: string; name: string; color: string; value: number; share: number };

export type ForecastHour = {
  time: Dayjs;
  consumption?: number;
  production?: number;
  /** The hourly-updated wind forecast, else the daily-updated one. */
  wind?: number;
};

export type FingridNow = {
  updatedAt: Dayjs;
  consumption: number;
  production: number;
  /** production − consumption: negative is import. */
  balance: number;
  selfSufficiency: number;
  sources: ProductionSource[];
};

export const PRODUCTION_SOURCES = [
  { id: FingridRealTimeEvents.Nuclear, key: "nuclear", name: "Ydinvoima", color: "#facc15" },
  { id: FingridRealTimeEvents.Wind, key: "wind", name: "Tuulivoima", color: "#38bdf8" },
  { id: FingridRealTimeEvents.Water, key: "water", name: "Vesivoima", color: "#3b82f6" },
  { id: FingridRealTimeEvents.Industrial, key: "industrial", name: "Teollisuus", color: "#a78bfa" },
  { id: FingridRealTimeEvents.DistrictHeating, key: "heating", name: "Kaukolämpö", color: "#fb923c" },
  { id: FingridRealTimeEvents.Condensation, key: "condensation", name: "Lauhdevoima", color: "#94a3b8" },
  { id: FingridRealTimeEvents.Other, key: "other", name: "Muu tuotanto", color: "#4ade80" },
] as const;

export const LATEST_DATASETS = [
  ...PRODUCTION_SOURCES.map((source) => source.id),
  FingridRealTimeEvents.AllProduction,
  FingridRealTimeEvents.AllConsumption,
];

export const FORECAST_DATASETS = [
  FingridEvents.OnceInHour_Wind,
  FingridEvents.OnceInDay_Wind,
  FingridHourEnergyEvents.ConsumptionForecast_Updating,
  FingridHourEnergyEvents.ProductionForecast_Updating,
];

/** The current totals and production mix; undefined without totals. */
export const fingridNow = (latest: FingridRow[]): FingridNow | undefined => {
  const find = (id: number) => latest.find((row) => row.dataset_id === id);
  const production = find(FingridRealTimeEvents.AllProduction);
  const consumption = find(FingridRealTimeEvents.AllConsumption);
  if (!production || !consumption) return undefined;

  const sources = PRODUCTION_SOURCES.map(({ id, ...source }) => {
    const value = find(id)?.value ?? 0;
    return { ...source, value, share: production.value ? value / production.value : 0 };
  }).sort((a, b) => b.value - a.value);

  return {
    updatedAt: dayjs(production.start_time),
    consumption: consumption.value,
    production: production.value,
    balance: production.value - consumption.value,
    selfSufficiency: consumption.value ? production.value / consumption.value : 0,
    sources,
  };
};

/**
 * The forecasts per hour from the current hour on. Fingrid sends 15-minute
 * values, averaged here. The chart ends where the wind and consumption
 * forecasts end. The production forecast follows the producers' plans and is
 * only complete through tomorrow (later it drops to a fraction), so it's cut
 * at the end of tomorrow, Helsinki time.
 */
export const forecastHours = (series: FingridRow[], now: Dayjs): ForecastHour[] => {
  const current = now.tz("Europe/Helsinki").startOf("hour");
  const productionUntil = current.add(1, "day").endOf("day").valueOf();

  const perHour = (datasetId: number, until = Infinity) => {
    const sums = new Map<number, { sum: number; n: number }>();
    for (const row of series) {
      if (row.dataset_id !== datasetId) continue;
      const hour = dayjs(row.start_time).startOf("hour").valueOf();
      if (hour < current.valueOf() || hour >= until) continue;
      const entry = sums.get(hour) ?? { sum: 0, n: 0 };
      entry.sum += row.value;
      entry.n += 1;
      sums.set(hour, entry);
    }
    return new Map([...sums].map(([hour, { sum, n }]) => [hour, sum / n]));
  };

  const consumption = perHour(FingridHourEnergyEvents.ConsumptionForecast_Updating);
  const production = perHour(FingridHourEnergyEvents.ProductionForecast_Updating, productionUntil);
  const windHourly = perHour(FingridEvents.OnceInHour_Wind);
  const windDaily = perHour(FingridEvents.OnceInDay_Wind);

  const last = Math.max(...consumption.keys(), ...windHourly.keys(), ...windDaily.keys(), -Infinity);
  if (last < current.valueOf()) return [];

  const hours: ForecastHour[] = [];
  for (let time = current; time.valueOf() <= last; time = time.add(1, "hour")) {
    const key = time.valueOf();
    hours.push({
      time,
      consumption: consumption.get(key),
      production: production.get(key),
      wind: windHourly.get(key) ?? windDaily.get(key),
    });
  }
  return hours;
};
