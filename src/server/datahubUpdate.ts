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

export const updateDatahubPoints = async (
  db: PrismaClient,
  points: Point[],
  { startDate, endDate, fetch }: { startDate: Dayjs; endDate: Dayjs; fetch: boolean },
): Promise<DatahubPointResult[]> => {
  const accounts = await db.meteringPoint.findMany({
    where: { metering_point_ean: { in: points.map((point) => point.ean) } },
    select: { metering_point_ean: true, reading_type: true, datahubAccount: { select: { name: true, endpoint: true } } },
  });
  const accountOf = new Map(accounts.map((row) => [row.metering_point_ean, row.datahubAccount]));
  const readingTypeOf = new Map(accounts.map((row) => [row.metering_point_ean, row.reading_type]));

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

  if (results.some((result) => result.status === "ok" || result.status === "missing_contract")) {
    // The readings are already saved; TimescaleDB's own refresh policy catches up.
    await refreshContinuousAggregates().catch((error: unknown) => {
      console.error("Refreshing the energies aggregates failed", error);
    });
  }
  return results;
};
