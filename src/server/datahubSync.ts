import { info, warn } from "console";
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import type { PrismaClient } from "@energyapp/generated/client";
import { refreshEnergies, remindDatahubLogins, updateDatahubPoints, type DatahubPointResult } from "@energyapp/server/datahubUpdate";
import { describeDatahubProblem } from "@energyapp/shared/datahubStatus";
import {
  DEFAULT_SCHEDULE,
  NON_FINAL_QUALITIES,
  PRODUCT_TYPE,
  TICK_MS,
  isSyncDue,
  syncWindowStart,
} from "@energyapp/server/datahubSchedule";

dayjs.extend(utc);
dayjs.extend(timezone);

// Automatic Datahub fetch (#51): what the update button does, for every
// household on its own schedule. Runs in the WebSocket server process.

type Point = { ean: string; name: string | null };

/** Outcomes a later run can fix: the logger was down, the login expired, the calculation failed. */
const RETRYABLE: DatahubPointResult["status"][] = ["login_required", "fetch_failed", "failed"];

const pointWindowStart = async (db: PrismaClient, ean: string, readingType: string, now: Dayjs) => {
  const where = { metering_point_ean: ean, product_type: PRODUCT_TYPE, reading_type: readingType };
  const [latest, nonFinal] = await Promise.all([
    db.electricity_observations.aggregate({ where, _max: { period_start: true } }),
    db.electricity_observations.aggregate({
      where: { ...where, quality: { in: NON_FINAL_QUALITIES }, period_start: { gte: now.subtract(31, "day").toDate() } },
      _min: { period_start: true },
    }),
  ]);
  return syncWindowStart(now, latest._max.period_start, nonFinal._min.period_start);
};

export type UpdatePoints = typeof updateDatahubPoints;

/** One pass: every household whose schedule is due, point by point. */
export const syncDatahub = async (
  db: PrismaClient,
  { now = dayjs(), update = updateDatahubPoints }: { now?: Dayjs; update?: UpdatePoints } = {},
) => {
  // Active metering points linked to an account, by household.
  const sources = await db.serviceAccess.findMany({
    where: { type: "METERING_POINT", availableTo: null },
    select: { accessId: true, accessName: true, householdId: true },
    orderBy: { accessName: "asc" },
  });
  const linked = await db.meteringPoint.findMany({
    where: { metering_point_ean: { in: sources.map((source) => source.accessId) }, datahubAccountId: { not: null } },
    select: { metering_point_ean: true, reading_type: true },
  });
  const readingTypeOf = new Map(linked.map((point) => [point.metering_point_ean, point.reading_type]));
  const byHousehold = new Map<number, Point[]>();
  for (const source of sources) {
    if (!readingTypeOf.has(source.accessId)) continue;
    const points = byHousehold.get(source.householdId) ?? [];
    points.push({ ean: source.accessId, name: source.accessName });
    byHousehold.set(source.householdId, points);
  }

  const schedules = await db.householdDatahubSync.findMany({ where: { householdId: { in: [...byHousehold.keys()] } } });
  const scheduleOf = new Map(schedules.map((schedule) => [schedule.householdId, schedule]));
  const summary = { households: 0, points: 0, problems: 0 };
  let wrote = false;

  for (const [householdId, points] of byHousehold) {
    const row = scheduleOf.get(householdId);
    const state = { lastRunAt: row?.lastRunAt ?? null, lastSuccessAt: row?.lastSuccessAt ?? null, changedAt: row?.updatedAt ?? null };
    if (!isSyncDue(row ?? DEFAULT_SCHEDULE, state, now)) continue;
    summary.households++;

    const results: DatahubPointResult[] = [];
    for (const point of points) {
      const startDate = await pointWindowStart(db, point.ean, readingTypeOf.get(point.ean)!, now);
      try {
        results.push(...await update(db, [point], { startDate, endDate: now, fetch: true, wholeMonths: false, refresh: false }));
      } catch (error) {
        warn(`Datahub sync for ${point.ean} failed: ${String(error)}`);
        results.push({ ean: point.ean, name: point.name, accountName: null, status: "failed" });
      }
    }
    summary.points += results.length;
    wrote ||= results.some((result) => result.status === "ok" || result.status === "missing_contract");

    const problems = results.map(describeDatahubProblem).filter((line): line is string => line !== null);
    summary.problems += problems.length;
    // A success means every fetch worked; a missing contract is still listed
    // as a problem, but trying again wouldn't help, so it doesn't cause a retry.
    const fetchFailed = results.some((result) => RETRYABLE.includes(result.status));
    const status = {
      lastRunAt: now.toDate(),
      lastError: problems.length > 0 ? problems.join("\n") : null,
      ...(fetchFailed ? {} : { lastSuccessAt: now.toDate() }),
    };
    await db.householdDatahubSync.upsert({
      where: { householdId },
      update: status,
      create: { householdId, ...status },
    });
  }

  if (wrote) await refreshEnergies();
  return summary;
};

/** Starts the background sync: checks the schedules a minute after startup and then every minute. */
export const startDatahubSync = (db: PrismaClient) => {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { households, points, problems } = await syncDatahub(db);
      if (households > 0) info(`Datahub sync done: ${households} households, ${points} metering points, ${problems} with problems`);
      await remindDatahubLogins(db);
    } catch (error) {
      warn(`Datahub sync failed: ${String(error)}`);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void run(), 60_000);
  setInterval(() => void run(), TICK_MS);
  info("Datahub background sync started (schedules checked every minute)");
};
