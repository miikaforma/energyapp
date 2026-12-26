import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import { formatMetricValue, isLimitMetric, LIMIT_METRICS, type RuuviAlertMetric } from "@energyapp/shared/ruuviAlerts";

dayjs.extend(utc);
dayjs.extend(timezone);

// The Finnish texts of every notification (#54). Programs only write facts to
// "notificationEvent"; the wording lives here. No database access, so it can be
// unit-tested.

const TZ = "Europe/Helsinki";

export type NotificationType =
  | "SHELLY_RUN_STARTED"
  | "SHELLY_RUN_ENDED"
  | "SHELLY_OFFLINE"
  | "SHELLY_ONLINE"
  | "SPOT_PRICES_PUBLISHED"
  | "DATAHUB_LOGIN_REQUIRED"
  | "DATA_SOURCE_STALE"
  | "RUUVI_ALERT_STARTED"
  | "RUUVI_ALERT_ENDED"
  | "RUUVI_OFFLINE"
  | "RUUVI_ONLINE"
  | "RUUVI_BATTERY_LOW";

export type EventFacts = {
  type: NotificationType;
  deviceId: string | null;
  groupKey: string | null;
  tag: string | null;
  data: Record<string, unknown>;
  occurredAt: Date;
};

/** What the service worker shows. `v: 2` tells it the texts are ready-made. */
export type PushMessage = {
  v: 2;
  type: NotificationType;
  title: string;
  body: string;
  url: string;
  tag?: string;
  timestamp: number;
};

/** How long a push may wait on the push service, and how urgent it is. */
export const DELIVERY: Record<NotificationType, { ttlSeconds: number; urgency: "high" | "normal" }> = {
  SHELLY_RUN_STARTED: { ttlSeconds: 3600, urgency: "high" },
  SHELLY_RUN_ENDED: { ttlSeconds: 3600, urgency: "high" },
  SHELLY_OFFLINE: { ttlSeconds: 3600, urgency: "high" },
  SHELLY_ONLINE: { ttlSeconds: 3600, urgency: "high" },
  SPOT_PRICES_PUBLISHED: { ttlSeconds: 12 * 3600, urgency: "normal" },
  DATAHUB_LOGIN_REQUIRED: { ttlSeconds: 24 * 3600, urgency: "normal" },
  DATA_SOURCE_STALE: { ttlSeconds: 12 * 3600, urgency: "normal" },
  RUUVI_ALERT_STARTED: { ttlSeconds: 6 * 3600, urgency: "high" },
  RUUVI_ALERT_ENDED: { ttlSeconds: 6 * 3600, urgency: "high" },
  RUUVI_OFFLINE: { ttlSeconds: 6 * 3600, urgency: "high" },
  RUUVI_ONLINE: { ttlSeconds: 6 * 3600, urgency: "high" },
  RUUVI_BATTERY_LOW: { ttlSeconds: 24 * 3600, urgency: "normal" },
};

const num = (value: unknown): number | null => {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  return Number.isFinite(n) ? n : null;
};
const date = (value: unknown): Date | null => {
  if (typeof value !== "string" && !(value instanceof Date)) return null;
  const d = dayjs(value);
  return d.isValid() ? d.toDate() : null;
};
const fi = (value: number, digits: number) =>
  value.toLocaleString("fi-FI", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const clock = (value: Date) => dayjs(value).tz(TZ).format("HH:mm");

/** "1 h 12 min", "45 min", "under a minute" in Finnish. */
export const formatDuration = (ms: number) => {
  const minutes = Math.round(ms / 60_000);
  if (minutes < 1) return "alle minuutin";
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} min`;
  return rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
};

/** Like formatDuration, but whole days from two days on ("3 vrk"). */
const outage = (ms: number) => (ms >= 48 * 3600_000 ? `${Math.floor(ms / (24 * 3600_000))} vrk` : formatDuration(ms));

/** "klo 13:34" today, "20.12. klo 13:34" on an earlier day. */
const when = (value: Date, now: Date) =>
  dayjs(value).tz(TZ).isSame(dayjs(now).tz(TZ), "day") ? `klo ${clock(value)}` : `${dayjs(value).tz(TZ).format("D.M.")} klo ${clock(value)}`;

const power = (watts: number) => (watts >= 1000 ? `${fi(watts / 1000, 1)} kW` : `${fi(watts, 0)} W`);
const energy = (wattHours: number) => (wattHours >= 1000 ? `${fi(wattHours / 1000, 1)} kWh` : `${fi(wattHours, 0)} Wh`);

const ruuviUrl = (event: EventFacts) =>
  event.deviceId ? `/statistics/ruuvi/${encodeURIComponent(event.deviceId)}` : "/statistics/ruuvi";

/** The user's own description of the rule, on its own line. */
const withDescription = (body: string, d: Record<string, unknown>) =>
  typeof d.description === "string" && d.description.trim() ? `${body}\n${d.description.trim()}` : body;

const sensorNames = (d: Record<string, unknown>) =>
  Array.isArray(d.sensors)
    ? d.sensors
        .map((sensor: unknown) => (sensor && typeof sensor === "object" && "name" in sensor ? String((sensor as { name: unknown }).name) : null))
        .filter((name): name is string => Boolean(name))
    : [];

const shellyUrl = (event: EventFacts) =>
  event.groupKey
    ? `/consumptions/shelly/group/${encodeURIComponent(event.groupKey)}`
    : `/consumptions/shelly/device/${encodeURIComponent(event.deviceId ?? "")}`;

/**
 * The push for an event. `targetName` is the device's or group's name, or the
 * Datahub account's name.
 */
export const buildMessage = (event: EventFacts, targetName: string): PushMessage => {
  const d = event.data;
  const base = { v: 2 as const, type: event.type, timestamp: event.occurredAt.getTime(), ...(event.tag ? { tag: event.tag } : {}) };

  switch (event.type) {
    case "SHELLY_RUN_STARTED": {
      const startedAt = date(d.startedAt) ?? event.occurredAt;
      const watts = num(d.powerW);
      return {
        ...base,
        title: targetName,
        body: `Kulutus alkoi klo ${clock(startedAt)}${watts !== null ? ` (${power(watts)})` : ""}.`,
        url: shellyUrl(event),
      };
    }
    case "SHELLY_RUN_ENDED": {
      const endedAt = date(d.endedAt) ?? event.occurredAt;
      const startedAt = date(d.startedAt);
      const wattHours = num(d.energyWh);
      const details = [
        startedAt ? `kesti ${formatDuration(endedAt.getTime() - startedAt.getTime())}` : null,
        wattHours !== null ? energy(wattHours) : null,
      ].filter(Boolean);
      return {
        ...base,
        title: targetName,
        body: `Kulutus loppui klo ${clock(endedAt)}${details.length > 0 ? `, ${details.join(", ")}` : ""}.`,
        url: shellyUrl(event),
      };
    }
    case "SHELLY_OFFLINE": {
      const since = date(d.lastSeenAt) ?? event.occurredAt;
      return { ...base, title: targetName, body: `Yhteys katkesi klo ${clock(since)}.`, url: shellyUrl(event) };
    }
    case "SHELLY_ONLINE": {
      const offlineSince = date(d.offlineSince);
      const away = offlineSince ? `, poissa ${formatDuration(event.occurredAt.getTime() - offlineSince.getTime())}` : "";
      return { ...base, title: targetName, body: `Yhteys palasi klo ${clock(event.occurredAt)}${away}.`, url: shellyUrl(event) };
    }
    case "SPOT_PRICES_PUBLISHED": {
      const day = typeof d.date === "string" ? d.date : dayjs(event.occurredAt).tz(TZ).add(1, "day").format("YYYY-MM-DD");
      const line = (label: string, key: string) => {
        const value = num(d[key]);
        return value === null ? null : `${label}: ${fi(value, 2)} c/kWh`;
      };
      return {
        ...base,
        title: `${dayjs(day).format("D.M.YYYY")} – hinnat julkaistu`,
        body: [
          line("Keskihinta", "average"),
          line("Alin hinta", "min"),
          line("Korkein hinta", "max"),
          line("Yön hinta (01:00–09:00)", "offPeak1"),
          line("Päivän hinta (09:00–21:00)", "peak"),
          line("Illan hinta (21:00–01:00)", "offPeak2"),
        ].filter(Boolean).join("\n"),
        url: `/spotPrices/PT15M?date=${day}`,
        tag: base.tag ?? `spot-prices-${day}`,
      };
    }
    case "DATAHUB_LOGIN_REQUIRED": {
      const since = date(d.since);
      const days = since ? Math.floor((event.occurredAt.getTime() - since.getTime()) / 86_400_000) : 0;
      return {
        ...base,
        title: d.reminder === true ? "Muistutus: Datahub-tili vaatii kirjautumisen" : "Datahub-tili vaatii kirjautumisen",
        body:
          (d.reminder === true && days >= 1
            ? `Tilin ${targetName} kirjautuminen on ollut vanhentuneena ${days} vrk. `
            : `Tilin ${targetName} kirjautuminen on vanhentunut. `) +
          "Aja InitialLogin ja vaihda loggerin cookies.txt.",
        url: "/settings/admin",
      };
    }
    case "DATA_SOURCE_STALE": {
      const label = typeof d.label === "string" ? d.label : "Datalähde";
      const logger = typeof d.logger === "string" ? d.logger : "loggeri";
      const lastData = date(d.lastDataAt);
      const since = date(d.since);
      const prices = d.source === "SPOT_PRICES";
      const url = "/settings/admin";
      if (d.recovered === true) {
        const backAt = date(d.backAt) ?? event.occurredAt;
        const from = date(d.dataBefore) ?? since;
        return {
          ...base,
          title: prices ? "Spot-hinnat päivittyvät taas" : `${label}-data palasi`,
          body: from ? `Katko ${outage(backAt.getTime() - from.getTime())}.` : "Data päivittyy taas.",
          url,
        };
      }
      const lastPower = num(d.lastPower);
      const producing = lastPower !== null && lastPower > 0 ? ` (tuotto ${power(lastPower)})` : "";
      const latest = lastData
        ? prices
          ? `Uusin hinta ${when(lastData, event.occurredAt)}.`
          : `Uusin data ${when(lastData, event.occurredAt)}${producing}.`
        : prices
          ? "Hintoja ei löydy."
          : "Dataa ei löydy.";
      const title = prices ? "Spot-hinnat puuttuvat" : `${label}-data ei päivity`;
      return {
        ...base,
        title: d.reminder === true ? `Muistutus: ${title.charAt(0).toLowerCase()}${title.slice(1)}` : title,
        body:
          (d.reminder === true && since ? `Katko jatkunut ${outage(event.occurredAt.getTime() - since.getTime())}. ` : "") +
          `${latest} Tarkista ${logger}.`,
        url,
      };
    }
    case "RUUVI_ALERT_STARTED":
    case "RUUVI_ALERT_ENDED": {
      const metric = (typeof d.metric === "string" ? d.metric : "TEMPERATURE") as RuuviAlertMetric;
      const limitMetric = isLimitMetric(metric) ? metric : "TEMPERATURE";
      const label = LIMIT_METRICS[limitMetric].label;
      const limit = num(d.limit);
      const value = num(d.value);
      const low = d.side === "low";
      const limitText = limit !== null ? formatMetricValue(limitMetric, limit) : "";
      const valueText = value !== null ? formatMetricValue(limitMetric, value) : null;
      if (event.type === "RUUVI_ALERT_STARTED") {
        return {
          ...base,
          title: targetName,
          body: withDescription(`${label} ${low ? "alle" : "yli"} ${limitText}${valueText ? `: ${valueText}` : ""}.`, d),
          url: ruuviUrl(event),
        };
      }
      const since = date(d.since);
      const endedAt = date(d.endedAt) ?? event.occurredAt;
      return {
        ...base,
        title: targetName,
        body: `${label} taas ${low ? "yli" : "alle"} ${limitText}${valueText ? ` (${valueText})` : ""}` +
          `${since ? `, oli ${low ? "alle" : "yli"} ${formatDuration(endedAt.getTime() - since.getTime())}` : ""}.`,
        url: ruuviUrl(event),
      };
    }
    case "RUUVI_OFFLINE": {
      const lastSeen = date(d.lastSeenAt);
      const seen = lastSeen ? `Viimeisin mittaus klo ${clock(lastSeen)}.` : "Ei mittauksia viimeiseen vuorokauteen.";
      const names = sensorNames(d);
      if (names.length > 1) {
        return { ...base, title: `${names.length} Ruuvi-anturia lakkasi lähettämästä`, body: `${names.join(", ")}. ${seen}`, url: ruuviUrl(event) };
      }
      return { ...base, title: targetName, body: withDescription(`Ei uusia mittauksia. ${seen}`, d), url: ruuviUrl(event) };
    }
    case "RUUVI_ONLINE": {
      const names = sensorNames(d);
      if (names.length > 1) {
        return { ...base, title: `${names.length} Ruuvi-anturia lähettää taas`, body: `${names.join(", ")}.`, url: ruuviUrl(event) };
      }
      const lastSeen = date(d.lastSeenAt);
      const backAt = date(d.backAt) ?? event.occurredAt;
      return {
        ...base,
        title: targetName,
        body: `Mittaukset palasivat${lastSeen ? `, katko ${formatDuration(backAt.getTime() - lastSeen.getTime())}` : ""}.`,
        url: ruuviUrl(event),
      };
    }
    case "RUUVI_BATTERY_LOW": {
      const volts = num(d.volts);
      return {
        ...base,
        title: targetName,
        body: withDescription(`Paristo vähissä${volts !== null ? ` (${fi(volts, 2)} V)` : ""}. Vaihda paristo.`, d),
        url: ruuviUrl(event),
      };
    }
  }
};

const minutesOf = (time: string) => {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

/** Whether `now` falls in a user's quiet hours (Helsinki time, may cross midnight). */
export const inQuietHours = (start: string | null, end: string | null, now: Date) => {
  if (!start || !end) return false;
  const from = minutesOf(start);
  const to = minutesOf(end);
  if (from === null || to === null || from === to) return false;
  const local = dayjs(now).tz(TZ);
  const current = local.hour() * 60 + local.minute();
  return from < to ? current >= from && current < to : current >= from || current < to;
};
