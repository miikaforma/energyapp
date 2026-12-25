// Ruuvi alert rules (#63): the measurements, their units and fixed rules.
// Shared by the alert check, the push texts and the settings UI.

export const RUUVI_ALERT_METRICS = ["OFFLINE", "BATTERY", "TEMPERATURE", "HUMIDITY", "CO2", "PM25"] as const;
export type RuuviAlertMetric = (typeof RUUVI_ALERT_METRICS)[number];
export type RuuviLimitMetric = "TEMPERATURE" | "HUMIDITY" | "CO2" | "PM25";
export type RuuviAlertSide = "low" | "high" | "offline" | "battery";

export const isLimitMetric = (metric: RuuviAlertMetric): metric is RuuviLimitMetric =>
  metric === "TEMPERATURE" || metric === "HUMIDITY" || metric === "CO2" || metric === "PM25";

export const LIMIT_METRICS: Record<RuuviLimitMetric, {
  label: string;
  unit: string;
  digits: number;
  /** The value must be back by this much before the alert ends. */
  margin: number;
  min: number;
  max: number;
  step: number;
  /** Filled in when the rule is turned on. */
  suggestion: { low: number | null; high: number | null };
}> = {
  TEMPERATURE: { label: "Lämpötila", unit: "°C", digits: 1, margin: 0.5, min: -40, max: 85, step: 0.5, suggestion: { low: null, high: null } },
  HUMIDITY: { label: "Kosteus", unit: "%", digits: 0, margin: 3, min: 0, max: 100, step: 1, suggestion: { low: null, high: null } },
  CO2: { label: "CO₂", unit: "ppm", digits: 0, margin: 50, min: 0, max: 40000, step: 50, suggestion: { low: null, high: 1200 } },
  PM25: { label: "PM2.5", unit: "µg/m³", digits: 0, margin: 5, min: 0, max: 1000, step: 1, suggestion: { low: null, high: 25 } },
};

export const METRIC_LABELS: Record<RuuviAlertMetric, string> = {
  OFFLINE: "Ei uusia mittauksia",
  BATTERY: "Paristo vähissä",
  TEMPERATURE: "Lämpötila",
  HUMIDITY: "Kosteus",
  CO2: "CO₂",
  PM25: "PM2.5",
};

export const OFFLINE_MINUTES = { min: 5, max: 1440, default: 30, presets: [5, 15, 30, 60, 180] } as const;

/** Ruuvi's own low-battery limit: the voltage drops in the cold without the battery being empty. */
export const batteryLimitVolts = (temperature: number | null) =>
  temperature === null || temperature >= 0 ? 2.5 : temperature >= -20 ? 2.3 : 2.0;

/** "Until turned back on" is stored as this date. */
export const MUTED_FOREVER = new Date("9999-12-31T00:00:00.000Z");

export const formatMetricValue = (metric: RuuviLimitMetric, value: number) => {
  const { digits, unit } = LIMIT_METRICS[metric];
  return `${value.toLocaleString("fi-FI", { minimumFractionDigits: digits, maximumFractionDigits: digits })} ${unit}`;
};
