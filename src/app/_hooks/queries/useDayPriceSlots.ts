import { useMemo } from "react";
import { type Dayjs } from "dayjs";
import { useSession } from "next-auth/react";
import { api } from "@energyapp/trpc/react";
import { TimePeriod } from "@energyapp/shared/enums";
import { useSettingsStore } from "@energyapp/app/_stores/settings/settings";
import { useMeteringPointStore } from "@energyapp/app/_stores/meteringPoint/meteringPoint";
import { toPriceSlots } from "@energyapp/utils/spotPriceDay";

/**
 * Price slots for the spot price day view between `start` and `end`. Signed in
 * with the contract source, each slot is priced with the contract valid then
 * (the selected household's consumption metering point); otherwise, and for
 * times without a contract, with the browser's own settings. With the
 * "lisätunti" setting the next day's first hour is included (`extraFrom` on).
 */
export default function useDayPriceSlots(timePeriod: TimePeriod, start: Dayjs, end: Dayjs) {
  const { status } = useSession();
  const { settings } = useSettingsStore();
  const meteringPointEan = useMeteringPointStore((state) => state.selected.AG01);
  const useContracts = status === "authenticated" && (settings.priceSource ?? "contract") === "contract";
  const minutes = timePeriod === TimePeriod.PT15M ? 15 : 60;
  const extra = settings.additionalHourInSpotPrices;
  // The range ends at 23:59:59.999; the extra hour starts right after it.
  const extraFrom = useMemo(() => end.add(1, "millisecond"), [end]);
  const fetchEnd = useMemo(() => (extra ? end.add(1, "hour") : end), [end, extra]);

  const prices = api.spotPrice.get.useQuery(
    { timePeriod, startTime: start, endTime: fetchEnd, additionalHour: false },
    { refetchInterval: 5 * 60 * 1000, retry: false },
  );
  const contracts = api.contract.getPricingContracts.useQuery(
    { startTime: start.toISOString(), endTime: fetchEnd.toISOString(), meteringPointEan },
    { enabled: useContracts, refetchOnWindowFocus: false },
  );

  const slots = useMemo(
    () =>
      toPriceSlots(prices.data?.prices ?? [], minutes, settings, useContracts ? contracts.data?.contracts : undefined).filter(
        (s) => !s.time.isBefore(start) && s.time.isBefore(fetchEnd),
      ),
    [prices.data, minutes, settings, useContracts, contracts.data, start, fetchEnd],
  );

  return {
    slots,
    minutes,
    useContracts,
    extraFrom: extra ? extraFrom : undefined,
    isLoading: prices.isLoading || (useContracts && contracts.isInitialLoading),
    notFound: prices.error?.data?.code === "NOT_FOUND",
  };
}
