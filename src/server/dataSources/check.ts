import { info, warn } from "console";
import { type PrismaClient } from "@energyapp/generated/client";
import { DATA_SOURCES, NOT_IN_USE_DAYS, type DataSourceKey } from "@energyapp/shared/dataSources";
import { evaluateSource } from "./evaluate";

const CHECK_INTERVAL_MS = 5 * 60_000;

/**
 * The newest data of each source. Every query is bounded by time so it stays cheap
 * on large hypertables (see #59); a source without data in the window is null.
 */
const NEWEST_SQL: Record<DataSourceKey, string> = {
  RUUVI: `SELECT max("time") AS t FROM ruuvi_measurements WHERE "time" > $1 AND "time" <= $2`,
  SHELLY: `SELECT max("time") AS t FROM shelly_historical_data WHERE "time" > $1 AND "time" <= $2`,
  HOMEWIZARD: `SELECT max("timestamp") AS t FROM homewizard_measurements WHERE "timestamp" > $1 AND "timestamp" <= $2`,
  MELCLOUD: `SELECT max("time") AS t FROM melcloud WHERE "time" > $1 AND "time" <= $2`,
  // One row per dataset, updated by the logger; the column holds UTC without a zone.
  FINGRID: `SELECT max(modified_at_utc AT TIME ZONE 'UTC') AS t FROM fingrid_latest_data WHERE modified_at_utc AT TIME ZONE 'UTC' > $1 AND modified_at_utc AT TIME ZONE 'UTC' <= $2`,
  // Prices are for the future: no upper bound.
  SPOT_PRICES: `SELECT max("time") AS t FROM day_ahead_prices WHERE "time" > $1 AND $2::timestamptz IS NOT NULL`,
  // With the newest reading's power, to tell a stop mid-production from the evening's 0 W.
  SOLAR: `SELECT "time" AS t, output_power_active AS p FROM solarman_inverter_data WHERE "time" > $1 AND "time" <= $2 ORDER BY "time" DESC LIMIT 1`,
};

type Newest = { at: Date | null; power: number | null };

const loadNewest = async (db: PrismaClient, key: DataSourceKey, now: Date): Promise<Newest> => {
  const from = new Date(now.getTime() - (NOT_IN_USE_DAYS + 1) * 24 * 3600 * 1000);
  // A little slack for clocks that run ahead.
  const to = new Date(now.getTime() + 10 * 60_000);
  try {
    const rows = await db.$queryRawUnsafe<{ t: Date | null; p?: number | null }[]>(NEWEST_SQL[key], from, to);
    return { at: rows[0]?.t ?? null, power: rows[0]?.p ?? null };
  } catch (error) {
    // A table that doesn't exist in this installation: the source isn't in use.
    warn(`Data source check: reading ${key} failed: ${String(error)}`);
    return { at: null, power: null };
  }
};

export type DataSourceCheckResult = { stale: string[]; recovered: string[]; reminded: string[] };

/** Checks every source once and writes events for the admins (#60). */
export const checkDataSources = async (db: PrismaClient, now = new Date()): Promise<DataSourceCheckResult> => {
  const result: DataSourceCheckResult = { stale: [], recovered: [], reminded: [] };
  const states = new Map((await db.dataSourceStatus.findMany()).map((row) => [row.source, row]));

  for (const source of DATA_SOURCES) {
    const state = states.get(source.key);
    // Older than the query window: keep the last time seen.
    const loaded = await loadNewest(db, source.key, now);
    const newest = loaded.at ?? state?.lastDataAt ?? null;
    const current = { staleSince: state?.staleSince ?? null, notifiedAt: state?.notifiedAt ?? null };
    const transition = evaluateSource(source.rule, newest, current, now, loaded.at ? loaded.power : null);

    let update = { lastDataAt: newest, staleSince: current.staleSince, notifiedAt: current.notifiedAt };
    let event: Record<string, unknown> | null = null;
    if (transition.kind === "stale") {
      update = { ...update, staleSince: now, notifiedAt: now };
      event = { reminder: false, recovered: false, since: now.toISOString() };
      result.stale.push(source.key);
    } else if (transition.kind === "remind") {
      update = { ...update, notifiedAt: now };
      event = { reminder: true, recovered: false, since: current.staleSince!.toISOString() };
      result.reminded.push(source.key);
    } else if (transition.kind === "recovered") {
      update = { ...update, staleSince: null, notifiedAt: null };
      event = {
        reminder: false,
        recovered: true,
        since: current.staleSince!.toISOString(),
        // The outage is counted from the last data before it.
        dataBefore: state?.lastDataAt?.toISOString() ?? null,
        backAt: now.toISOString(),
      };
      result.recovered.push(source.key);
    }

    await db.$transaction(async (tx) => {
      await tx.dataSourceStatus.upsert({
        where: { source: source.key },
        create: { source: source.key, ...update, checkedAt: now },
        update: { ...update, checkedAt: now },
      });
      if (event) {
        await tx.notificationEvent.create({
          data: {
            type: "DATA_SOURCE_STALE",
            // Pushes of one source replace each other, so "back" replaces "stopped".
            tag: `data-source-${source.key}`,
            occurredAt: now,
            data: {
              ...event,
              source: source.key,
              label: source.label,
              logger: source.logger,
              lastDataAt: newest?.toISOString() ?? null,
              ...(loaded.at && loaded.power !== null ? { lastPower: loaded.power } : {}),
            },
          },
        });
      }
    });
  }
  return result;
};

export const startDataSourceCheck = (db: PrismaClient) => {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { stale, recovered, reminded } = await checkDataSources(db);
      if (stale.length + recovered.length + reminded.length > 0) {
        info(`Data sources: stale ${stale.join(", ") || "-"}, recovered ${recovered.join(", ") || "-"}, reminded ${reminded.join(", ") || "-"}`);
      }
    } catch (error) {
      warn(`Data source check failed: ${String(error)}`);
    } finally {
      running = false;
    }
  };
  // Give the loggers a moment after a deploy before the first check.
  setTimeout(() => void run(), 2 * 60_000);
  setInterval(() => void run(), CHECK_INTERVAL_MS);
  info("Data source check started (every 5 minutes)");
};
