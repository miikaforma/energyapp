import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

type ChainContract = {
  id: number;
  start_date: Date;
  end_date: Date | null;
};

/**
 * End dates for a metering point's contracts. Contracts follow each other
 * without gaps or overlaps: each ends one second before the next one starts
 * and the newest stays open. Returns only the contracts whose end date must
 * change.
 */
export function getContractEndDateUpdates(contracts: ChainContract[]) {
  const sorted = [...contracts].sort(
    (first, second) => first.start_date.valueOf() - second.start_date.valueOf() || first.id - second.id,
  );
  const updates: Array<{ id: number; end_date: Date | null }> = [];
  sorted.forEach((contract, index) => {
    const next = sorted[index + 1];
    const endDate = next ? new Date(next.start_date.valueOf() - 1000) : null;
    if ((contract.end_date?.valueOf() ?? null) !== (endDate?.valueOf() ?? null)) {
      updates.push({ id: contract.id, end_date: endDate });
    }
  });
  return updates;
}

/** Another contract that starts on the same Helsinki day, if any. */
export function findSameDayContract<T extends { id: number; start_date: Date }>(
  contracts: T[],
  startDate: Date,
  excludeId?: number,
) {
  const day = dayjs(startDate).tz("Europe/Helsinki").format("YYYY-MM-DD");
  return contracts.find((contract) =>
    contract.id !== excludeId &&
    dayjs(contract.start_date).tz("Europe/Helsinki").format("YYYY-MM-DD") === day,
  );
}
