import { info, warn } from "console";
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc.js";
import timezone from "dayjs/plugin/timezone.js";

import type { PrismaClient } from "@energyapp/generated/client";
import { Prisma } from "@energyapp/generated/client";
import { MelCloudLoginError } from "@energyapp/server/integration/melcloudClient";
import { CredentialBlockedError } from "@energyapp/server/melcloudCredentials";

dayjs.extend(utc);
dayjs.extend(timezone);

// Background fetch of MELCloud hourly data (#48). MELCloud keeps hourly data
// for about two weeks, after which only daily totals remain, so every active
// device's recent days are fetched and stored without anyone opening the page.

const TZ = "Europe/Helsinki";
export const SYNC_WINDOW_DAYS = 13;
const INTERVAL_MS = 6 * 60 * 60 * 1000;

export type StoredDay = { day: string; hours: number; lastUpdate: Date };

/**
 * The days to fetch: past days in the window that aren't complete, plus
 * today. A past day is complete when it has at least 23 hourly rows (DST) and
 * was last written after the day ended, so a day fetched while it was still
 * running gets fetched again once.
 */
export const daysToSync = (stored: StoredDay[], now: Dayjs, availableFrom: Date | null, windowDays = SYNC_WINDOW_DAYS): Dayjs[] => {
  const today = now.tz(TZ).startOf("day");
  const byDay = new Map(stored.map((s) => [s.day, s]));
  const firstDay = availableFrom ? dayjs(availableFrom).tz(TZ).startOf("day") : null;
  const days: Dayjs[] = [];
  for (let back = windowDays; back >= 1; back--) {
    const day = today.subtract(back, "day");
    if (firstDay && day.isBefore(firstDay)) continue;
    const s = byDay.get(day.format("YYYY-MM-DD"));
    const complete = s && s.hours >= 23 && s.lastUpdate >= day.add(1, "day").toDate();
    if (!complete) days.push(day);
  }
  days.push(today);
  return days;
};

type Db = Pick<PrismaClient, "serviceAccess" | "$queryRaw">;
export type FetchDay = (deviceId: string, from: Dayjs, to: Dayjs) => Promise<unknown>;

const defaultFetchDay: FetchDay = async (deviceId, from, to) => {
  const { fetchDataFromMelCloud } = await import("@energyapp/server/integration/melcloud");
  return fetchDataFromMelCloud(deviceId, from, to);
};

/** One pass over every active MELCloud device. Requests run one at a time. */
export const syncMelcloud = async (
  db: Db,
  { now = dayjs(), fetchDay = defaultFetchDay, delayMs = 1000 }: { now?: Dayjs; fetchDay?: FetchDay; delayMs?: number } = {},
) => {
  const devices = await db.serviceAccess.findMany({
    where: { type: "MELCLOUD", availableTo: null, credentialId: { not: null }, credential: { loginError: null } },
    select: { accessId: true, availableFrom: true, credentialId: true },
    orderBy: { accessId: "asc" },
  });
  const blocked = new Set<number>();
  const result = { fetched: 0, failed: 0 };
  const since = now.tz(TZ).startOf("day").subtract(SYNC_WINDOW_DAYS, "day").toDate();

  for (const device of devices) {
    if (blocked.has(device.credentialId!)) continue;
    const stored = await db.$queryRaw<StoredDay[]>(Prisma.sql`
      SELECT to_char(time AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS day,
             count(*)::int AS hours,
             max("updatedAt") AS "lastUpdate"
      FROM melcloud_hourly_energy_consumption
      WHERE device_id = ${Number(device.accessId)} AND time >= ${since}
      GROUP BY 1`);
    for (const day of daysToSync(stored, now, device.availableFrom)) {
      const end = day.endOf("day");
      try {
        await fetchDay(device.accessId, day, end.isAfter(now) ? now.tz(TZ) : end);
        result.fetched++;
      } catch (error) {
        result.failed++;
        if (error instanceof MelCloudLoginError || error instanceof CredentialBlockedError) {
          // Stored on the credential; skip its other devices too.
          blocked.add(device.credentialId!);
        }
        warn(`MELCloud sync for ${device.accessId} on ${day.format("YYYY-MM-DD")} failed: ${String(error)}`);
        break; // next device; this one is tried again next run
      }
      if (delayMs) await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  return result;
};

/** Starts the background fetch: 30 s after startup and every 6 hours. */
export const startMelcloudSync = (db: Db) => {
  let running = false;
  const run = async () => {
    if (running) return;
    running = true;
    try {
      const { fetched, failed } = await syncMelcloud(db);
      info(`MELCloud sync done: ${fetched} days fetched, ${failed} failed`);
    } catch (error) {
      warn(`MELCloud sync failed: ${String(error)}`);
    } finally {
      running = false;
    }
  };
  setTimeout(() => void run(), 30_000);
  setInterval(() => void run(), INTERVAL_MS);
  info("MELCloud background sync started (every 6 h)");
};
