import { type Dayjs } from "dayjs";

import type { PrismaClient } from "@energyapp/generated/client";
import {
  recalculateWithContract,
  refreshContinuousAggregates,
  updateFromDatahub,
  type RecalculateResult,
} from "@energyapp/server/integration/datahub";
import { TimePeriod } from "@energyapp/shared/enums";

// Updates metering points one by one (#50): each point succeeds or fails on its
// own, so one unlinked point or expired login doesn't stop the others. Used by
// the manual update and recalculation buttons, and by the background sync (#51).

export type DatahubPointStatus =
  | "ok"
  | "no_data"
  | "no_account"
  | "login_required"
  | "fetch_failed"
  | "missing_contract"
  | "failed";

export type DatahubPointResult = {
  ean: string;
  name: string | null;
  accountName: string | null;
  status: DatahubPointStatus;
};

type Point = { ean: string; name: string | null };

const RESOLUTIONS = [TimePeriod.PT1H, TimePeriod.PT15M] as const;

/** One status for both resolutions: a failure wins, `no_data` only if neither had data. */
export const combineRecalculateResults = (results: RecalculateResult[]): RecalculateResult => {
  if (results.includes("failed")) return "failed";
  if (results.includes("missing_contract")) return "missing_contract";
  if (results.every((result) => result === "no_data")) return "no_data";
  return "ok";
};

type UpdateOptions = {
  startDate: Dayjs;
  endDate: Dayjs;
  /** false: recalculate the stored readings only. */
  fetch: boolean;
  /** Fetch whole months around the range (the buttons) or exactly the range (the sync, #51). Default true. */
  wholeMonths?: boolean;
  /** Refresh the energies aggregates afterwards. The sync refreshes once after all points. Default true. */
  refresh?: boolean;
};

/** Statuses after which the point's Datahub account is known to work. */
const FETCHED: DatahubPointStatus[] = ["ok", "no_data", "missing_contract", "failed"];

export const updateDatahubPoints = async (
  db: PrismaClient,
  points: Point[],
  { startDate, endDate, fetch, wholeMonths = true, refresh = true }: UpdateOptions,
): Promise<DatahubPointResult[]> => {
  const rows = await db.meteringPoint.findMany({
    where: { metering_point_ean: { in: points.map((point) => point.ean) } },
    select: { metering_point_ean: true, reading_type: true, datahubAccount: { select: { id: true, name: true, endpoint: true } } },
  });
  const accountOf = new Map(rows.map((row) => [row.metering_point_ean, row.datahubAccount]));
  const readingTypeOf = new Map(rows.map((row) => [row.metering_point_ean, row.reading_type]));

  const updateOne = async ({ ean, name }: Point): Promise<DatahubPointResult> => {
    const account = accountOf.get(ean) ?? null;
    const readingType = readingTypeOf.get(ean) ?? "BN01";
    const result = (status: DatahubPointStatus) => ({ ean, name, accountName: account?.name ?? null, status });

    if (fetch) {
      if (!account) return result("no_account");
      for (const timePeriod of RESOLUTIONS) {
        const fetched = await updateFromDatahub({
          endpoint: account.endpoint,
          timePeriod,
          meteringPointEAN: ean,
          startDate,
          endDate,
          readingType,
          wholeMonths,
        });
        if (fetched === "unauthorized") return result("login_required");
        if (!fetched) return result("fetch_failed");
      }
    }

    const recalculated: RecalculateResult[] = [];
    for (const timePeriod of RESOLUTIONS) {
      recalculated.push(await recalculateWithContract({ timePeriod, meteringPointEAN: ean, startDate, endDate, readingType }));
    }
    return result(combineRecalculateResults(recalculated));
  };

  const results = await Promise.all(points.map(updateOne));
  console.info("Datahub update results", results.map(({ ean, status }) => `${ean}: ${status}`));

  if (fetch) await recordLoginStatus(db, results.map((result) => ({ accountId: accountOf.get(result.ean)?.id, status: result.status })));

  if (refresh && results.some((result) => result.status === "ok" || result.status === "missing_contract")) {
    await refreshEnergies();
  }
  return results;
};

/** Refreshes the energies aggregates; the readings are saved either way, so a failure is only logged. */
export const refreshEnergies = () =>
  refreshContinuousAggregates().catch((error: unknown) => {
    // TimescaleDB's own refresh policy catches up.
    console.error("Refreshing the energies aggregates failed", error);
  });

/**
 * Keeps datahubAccount.loginRequiredAt current (#51): set on the first 401,
 * cleared once a fetch through the account works again.
 */
const recordLoginStatus = async (db: PrismaClient, outcomes: { accountId?: number; status: DatahubPointStatus }[]) => {
  const expired = new Set<number>();
  const working = new Set<number>();
  for (const { accountId, status } of outcomes) {
    if (accountId === undefined) continue;
    if (status === "login_required") expired.add(accountId);
    else if (FETCHED.includes(status)) working.add(accountId);
  }
  if (expired.size > 0) {
    await db.datahubAccount.updateMany({ where: { id: { in: [...expired] }, loginRequiredAt: null }, data: { loginRequiredAt: new Date() } });
  }
  const recovered = [...working].filter((id) => !expired.has(id));
  if (recovered.length > 0) {
    await db.datahubAccount.updateMany({ where: { id: { in: recovered }, loginRequiredAt: { not: null } }, data: { loginRequiredAt: null } });
  }
};
