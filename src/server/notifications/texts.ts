import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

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
  | "DATAHUB_LOGIN_REQUIRED";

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

const power = (watts: number) => (watts >= 1000 ? `${fi(watts / 1000, 1)} kW` : `${fi(watts, 0)} W`);
const energy = (wattHours: number) => (wattHours >= 1000 ? `${fi(wattHours / 1000, 1)} kWh` : `${fi(wattHours, 0)} Wh`);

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
