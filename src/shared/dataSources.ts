// The data sources the instance admin is told about when they stop (#60).
// Each is a logger writing into one table; the check reads its newest row.

export type DataSourceKey = "RUUVI" | "SHELLY" | "HOMEWIZARD" | "MELCLOUD" | "FINGRID" | "SPOT_PRICES" | "SOLAR";

export type DataSourceRule =
  /** Stale when the newest row is older than this many minutes. */
  | {
      kind: "age";
      minutes: number;
      /** Only between SOLAR_DAYTIME hours, Helsinki time. */
      daytimeOnly?: boolean;
      /** Only in these months (1–12, inclusive), e.g. not while snow can cover the panels. */
      months?: [number, number];
      /**
       * Also stale, at any time of year, when the newest reading still showed
       * production (power > 0) and is older than this many minutes: a normal day
       * ends with the inverter reporting 0 W for a while.
       */
      whileProducingMinutes?: number;
    }
  /** Stale when today's prices are missing, and from 15:00 Helsinki tomorrow's. */
  | { kind: "prices" };

export type DataSourceDefinition = {
  key: DataSourceKey;
  label: string;
  /** The logger to look at, for the push text. */
  logger: string;
  rule: DataSourceRule;
};

export const DATA_SOURCES: DataSourceDefinition[] = [
  { key: "RUUVI", label: "Ruuvi", logger: "RuuviIngestor", rule: { kind: "age", minutes: 15 } },
  { key: "SHELLY", label: "Shelly", logger: "ShellyLogger", rule: { kind: "age", minutes: 15 } },
  { key: "HOMEWIZARD", label: "HomeWizard", logger: "HomeWizardLogger", rule: { kind: "age", minutes: 15 } },
  { key: "MELCLOUD", label: "MELCloud", logger: "MELCloudLogger", rule: { kind: "age", minutes: 30 } },
  { key: "FINGRID", label: "Fingrid", logger: "FingridLogger", rule: { kind: "age", minutes: 120 } },
  { key: "SPOT_PRICES", label: "Spot-hinnat", logger: "DayAheadPrices", rule: { kind: "prices" } },
  { key: "SOLAR", label: "Aurinkovoimala", logger: "SofarKTLXLogger", rule: { kind: "age", minutes: 120, daytimeOnly: true, months: [4, 10], whileProducingMinutes: 15 } },
];

export const dataSourceByKey = (key: string) => DATA_SOURCES.find((source) => source.key === key);

/** A source with no data in this long counts as not in use and isn't watched. */
export const NOT_IN_USE_DAYS = 30;

/** Reminders go out once a day while a source stays stale, for at most this many days. */
export const REMINDER_DAYS = 7;

/** Tomorrow's prices are expected by this hour, Helsinki time. */
export const PRICES_DUE_HOUR = 15;

/** Solar data is expected only between these hours, Helsinki time (light all year in Finland). */
export const SOLAR_DAYTIME = { from: 10, to: 14 };
