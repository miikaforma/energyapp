import { info, warn } from "console";

import { Prisma, type PrismaClient, type ruuviAlertRule } from "@energyapp/generated/client";
import { isLimitMetric, type RuuviLimitMetric } from "@energyapp/shared/ruuviAlerts";
import {
  evaluateBattery,
  evaluateLimit,
  evaluateOffline,
  type BatteryBucket,
  type Bucket,
  type Transition,
} from "@energyapp/server/ruuviAlerts/evaluate";

// The Ruuvi alert check (#63): every minute in the WS process, each enabled rule
// is compared with the newest readings. Alerts that start or end become
// notification events for that one user; the sender does the rest.

const MINUTE = 60_000;
/** How far back to look for a sensor's newest reading (the longest offline limit is 24 h). */
const OFFLINE_LOOKBACK_MS = 25 * 60 * MINUTE;
const LIMIT_WINDOW_MS = 20 * MINUTE;
const BATTERY_WINDOW_MS = 80 * MINUTE;

const COLUMNS: Record<RuuviLimitMetric, string> = {
  TEMPERATURE: "temperature",
  HUMIDITY: "humidity",
  CO2: "co2",
  PM25: "pm2_5",
};

type Row = { mac: string; bucket: Date; min: number | null; max: number | null; avg: number | null };

const loadLimitBuckets = async (db: PrismaClient, macs: string[], metric: RuuviLimitMetric, now: Date) => {
  if (macs.length === 0) return new Map<string, Bucket[]>();
  const column = Prisma.raw(`"${COLUMNS[metric]}"`);
  const rows = await db.$queryRaw<Row[]>`
    SELECT mac, time_bucket('1 minute', "time") AS bucket,
           min(${column})::float8 AS min, max(${column})::float8 AS max, avg(${column})::float8 AS avg
    FROM ruuvi_measurements
    WHERE mac IN (${Prisma.join(macs)})
      AND "time" > ${new Date(now.getTime() - LIMIT_WINDOW_MS)}
      AND ${column} IS NOT NULL
    GROUP BY mac, bucket
  `;
  const byMac = new Map<string, Bucket[]>();
  for (const row of rows) {
    if (row.min === null || row.max === null || row.avg === null) continue;
    const list = byMac.get(row.mac) ?? [];
    list.push({ start: row.bucket.getTime(), min: row.min, max: row.max, avg: row.avg });
    byMac.set(row.mac, list);
  }
  return byMac;
};

const loadBatteryBuckets = async (db: PrismaClient, macs: string[], now: Date) => {
  if (macs.length === 0) return new Map<string, BatteryBucket[]>();
  const rows = await db.$queryRaw<Array<{ mac: string; bucket: Date; volts: number | null; temperature: number | null }>>`
    SELECT mac, time_bucket('5 minutes', "time") AS bucket,
           avg(battery_voltage)::float8 AS volts, avg(temperature)::float8 AS temperature
    FROM ruuvi_measurements
    WHERE mac IN (${Prisma.join(macs)})
      AND "time" > ${new Date(now.getTime() - BATTERY_WINDOW_MS)}
      AND battery_voltage IS NOT NULL
    GROUP BY mac, bucket
  `;
  const byMac = new Map<string, BatteryBucket[]>();
  for (const row of rows) {
    if (row.volts === null) continue;
    const list = byMac.get(row.mac) ?? [];
    list.push({ start: row.bucket.getTime(), volts: row.volts, temperature: row.temperature });
    byMac.set(row.mac, list);
  }
  return byMac;
};

const loadLatest = async (db: PrismaClient, macs: string[], now: Date) => {
  const rows = await db.$queryRaw<Array<{ mac: string; latest: Date }>>`
    SELECT mac, max("time") AS latest
    FROM ruuvi_measurements
    WHERE mac IN (${Prisma.join(macs)})
      AND "time" > ${new Date(now.getTime() - OFFLINE_LOOKBACK_MS)}
    GROUP BY mac
  `;
  return new Map(rows.map((row) => [row.mac, row.latest]));
};

const sideLimit = (rule: ruuviAlertRule, side: string) =>
  side === "low" ? rule.lowLimit : side === "high" ? rule.highLimit : null;

export type RuuviCheckResult = { rules: number; started: number; ended: number; events: number };

/** Checks every enabled rule once. `now` is for tests. */
export const checkRuuviAlerts = async (db: PrismaClient, now = new Date()): Promise<RuuviCheckResult> => {
  const allRules = await db.ruuviAlertRule.findMany({ where: { enabled: true } });
  if (allRules.length === 0) return { rules: 0, started: 0, ended: 0, events: 0 };

  // Rules for sensors the user can no longer see are kept but not checked.
  const access = await db.user_effective_access.findMany({
    where: {
      type: "RUUVI",
      userId: { in: [...new Set(allRules.map((rule) => rule.userId))] },
      accessId: { in: [...new Set(allRules.map((rule) => rule.accessId))] },
    },
    select: { userId: true, accessId: true },
  });
  const visible = new Set(access.map((row) => `${row.userId}|${row.accessId}`));
  const rules = allRules.filter((rule) => visible.has(`${rule.userId}|${rule.accessId}`));
  if (rules.length === 0) return { rules: 0, started: 0, ended: 0, events: 0 };

  const macs = [...new Set(rules.map((rule) => rule.accessId))];
  const macsFor = (predicate: (rule: ruuviAlertRule) => boolean) =>
    [...new Set(rules.filter(predicate).map((rule) => rule.accessId))];
  const limitMetrics = [...new Set(rules.map((rule) => rule.metric).filter(isLimitMetric))];

  const [latest, battery, names, ...limitBuckets] = await Promise.all([
    loadLatest(db, macs, now),
    loadBatteryBuckets(db, macsFor((rule) => rule.metric === "BATTERY"), now),
    db.serviceAccess.findMany({ where: { accessId: { in: macs } }, select: { accessId: true, accessName: true } }),
    ...limitMetrics.map((metric) => loadLimitBuckets(db, macsFor((rule) => rule.metric === metric), metric, now)),
  ]);
  const bucketsByMetric = new Map(limitMetrics.map((metric, index) => [metric, limitBuckets[index]!]));
  const nameOf = new Map(names.map((row) => [row.accessId, row.accessName ?? row.accessId]));

  const updates: Prisma.PrismaPromise<unknown>[] = [];
  const events: Prisma.notificationEventCreateManyInput[] = [];
  const offlineStarts = new Map<string, Array<{ rule: ruuviAlertRule; transition: Extract<Transition, { kind: "start" }> }>>();
  const offlineEnds = new Map<string, Array<{ rule: ruuviAlertRule; transition: Extract<Transition, { kind: "end" }> }>>();
  let started = 0;
  let ended = 0;

  for (const rule of rules) {
    const latestAt = latest.get(rule.accessId) ?? null;
    const transition: Transition =
      rule.metric === "OFFLINE"
        ? evaluateOffline(rule, rule, latestAt, now)
        : rule.metric === "BATTERY"
          ? evaluateBattery(rule, battery.get(rule.accessId) ?? [])
          : evaluateLimit(
              { metric: rule.metric, lowLimit: rule.lowLimit, highLimit: rule.highLimit },
              rule,
              bucketsByMetric.get(rule.metric)?.get(rule.accessId) ?? [],
              latestAt,
              now,
            );
    if (transition.kind === "none") continue;

    const muted = rule.mutedUntil !== null && rule.mutedUntil > now;
    const base = {
      userId: rule.userId,
      deviceId: rule.accessId,
      tag: `ruuvi-alert-${rule.id}`,
      occurredAt: now,
    };
    const facts = {
      metric: rule.metric,
      description: rule.description ?? undefined,
      ignoreQuietHours: rule.ignoreQuietHours,
    };

    if (transition.kind === "start") {
      started++;
      updates.push(db.ruuviAlertRule.update({
        where: { id: rule.id },
        data: {
          activeSince: transition.since,
          activeSide: transition.side,
          activeValue: transition.value,
          lastSeenAt: transition.lastSeenAt ?? null,
        },
      }));
      if (muted) continue;
      if (rule.metric === "OFFLINE") {
        offlineStarts.set(rule.userId, [...(offlineStarts.get(rule.userId) ?? []), { rule, transition }]);
      } else if (rule.metric === "BATTERY") {
        events.push({ ...base, type: "RUUVI_BATTERY_LOW", data: { ...facts, volts: transition.value, since: transition.since } });
      } else {
        events.push({
          ...base,
          type: "RUUVI_ALERT_STARTED",
          data: { ...facts, side: transition.side, limit: sideLimit(rule, transition.side), value: transition.value, since: transition.since },
        });
      }
    } else {
      ended++;
      updates.push(db.ruuviAlertRule.update({
        where: { id: rule.id },
        data: { activeSince: null, activeSide: null, activeValue: null, lastSeenAt: null },
      }));
      if (transition.kind === "clear" || muted) continue;
      if (rule.metric === "OFFLINE") {
        offlineEnds.set(rule.userId, [...(offlineEnds.get(rule.userId) ?? []), { rule, transition }]);
      } else if (isLimitMetric(rule.metric) && rule.activeSide) {
        events.push({
          ...base,
          type: "RUUVI_ALERT_ENDED",
          data: {
            ...facts,
            side: rule.activeSide,
            limit: sideLimit(rule, rule.activeSide),
            value: transition.value,
            since: rule.activeSince,
            endedAt: transition.at,
          },
        });
      }
    }
  }

  // Several of a user's sensors stopping (or coming back) in the same check
  // is most likely the gateway or the ingestor: one push lists them.
  const groupEvents = (
    byUser: Map<string, Array<{ rule: ruuviAlertRule; transition: Transition }>>,
    type: "RUUVI_OFFLINE" | "RUUVI_ONLINE",
  ) => {
    for (const [userId, items] of byUser) {
      const sensors = items.map(({ rule }) => ({ id: rule.accessId, name: nameOf.get(rule.accessId) ?? rule.accessId }));
      const ignoreQuietHours = items.some(({ rule }) => rule.ignoreQuietHours);
      if (items.length === 1) {
        const { rule, transition } = items[0]!;
        events.push({
          userId,
          deviceId: rule.accessId,
          tag: `ruuvi-alert-${rule.id}`,
          occurredAt: now,
          type,
          data: type === "RUUVI_OFFLINE"
            ? { metric: "OFFLINE", description: rule.description ?? undefined, ignoreQuietHours, lastSeenAt: transition.kind === "start" ? transition.lastSeenAt ?? null : null }
            : { metric: "OFFLINE", description: rule.description ?? undefined, ignoreQuietHours, lastSeenAt: rule.lastSeenAt, backAt: transition.kind === "end" ? transition.at : now },
        });
      } else {
        const lastSeen = items
          .map(({ rule, transition }) => (type === "RUUVI_OFFLINE" && transition.kind === "start" ? transition.lastSeenAt : rule.lastSeenAt))
          .filter((value): value is Date => value instanceof Date)
          .sort((left, right) => right.getTime() - left.getTime())[0] ?? null;
        events.push({
          userId,
          deviceId: null,
          tag: `ruuvi-offline-${userId}-${now.getTime()}`,
          occurredAt: now,
          type,
          data: { metric: "OFFLINE", ignoreQuietHours, sensors, lastSeenAt: lastSeen },
        });
      }
    }
  };
  groupEvents(offlineStarts, "RUUVI_OFFLINE");
  groupEvents(offlineEnds, "RUUVI_ONLINE");

  if (updates.length > 0 || events.length > 0) {
    await db.$transaction([...updates, ...(events.length > 0 ? [db.notificationEvent.createMany({ data: events })] : [])]);
  }
  return { rules: rules.length, started, ended, events: events.length };
};

/** Starts the check: a minute after startup and then every minute. */
export const startRuuviAlerts = (db: PrismaClient) => {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { started, ended, events } = await checkRuuviAlerts(db);
      if (started + ended > 0) info(`Ruuvi alerts: ${started} started, ${ended} ended, ${events} notifications`);
    } catch (error) {
      warn(`Ruuvi alert check failed: ${String(error)}`);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void run(), 60_000);
  setInterval(() => void run(), MINUTE);
  info("Ruuvi alert check started (every minute)");
};
