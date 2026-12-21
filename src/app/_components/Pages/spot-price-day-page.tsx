"use client";

import { useEffect, useMemo, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import "dayjs/locale/fi";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useSession } from "next-auth/react";
import { Button } from "antd";
import { CalendarOutlined, RedoOutlined } from "@ant-design/icons";
import { api } from "@energyapp/trpc/react";
import { TimePeriod } from "@energyapp/shared/enums";
import { useSettingsStore } from "@energyapp/app/_stores/settings/settings";
import useGetSpotPriceRange from "@energyapp/app/_hooks/queries/useGetSpotPriceRange";
import useDayPriceSlots from "@energyapp/app/_hooks/queries/useDayPriceSlots";
import useUpdateSpotPrices from "@energyapp/app/_hooks/mutations/useUpdateSpotPrices";
import { DayDatePicker } from "@energyapp/app/_components/FormItems/antd-day-datepicker";
import PeriodBar from "@energyapp/app/_components/Navigation/period-bar";
import { currentSlot, type PriceView } from "@energyapp/utils/spotPriceDay";
import { CheapestTimes, DayCard, NowCard, PriceBars, SlotList, spotCard } from "../SpotPrice/day-view";

dayjs.extend(utc);
dayjs.extend(timezone);

/** Ticks once a minute so "now" (the current slot, past slots, today) moves along. */
const useNow = () => {
  const [now, setNow] = useState(() => dayjs());
  useEffect(() => {
    const id = setInterval(() => setNow(dayjs()), 30 * 1000);
    return () => clearInterval(id);
  }, []);
  return now;
};

/**
 * The spot price day view (Tunti / 15 min). Today shows today and tomorrow;
 * any other day only itself. `?date=YYYY-MM-DD` opens a given day.
 */
export default function SpotPriceDayPage({ timePeriod }: { timePeriod: TimePeriod }) {
  const router = useRouter();
  const dateParam = useSearchParams().get("date");
  const { status } = useSession();
  const { settings, setSettings } = useSettingsStore();
  const view: PriceView = settings.dayPriceView ?? "full";
  const now = useNow();
  const today = now.startOf("day");

  // undefined = today, following the clock past midnight.
  const [picked, setPicked] = useState<Dayjs | undefined>(() => {
    const d = dateParam ? dayjs(dateParam) : undefined;
    return d?.isValid() && !d.isSame(dayjs(), "day") ? d.startOf("day") : undefined;
  });
  const date = picked ?? today;
  const isToday = date.isSame(today, "day");
  const setDate = (d: Dayjs) => setPicked(d.isSame(dayjs(), "day") ? undefined : d.startOf("day"));

  const dayKey = date.format("YYYY-MM-DD");
  const range = useMemo(() => {
    const start = dayjs(dayKey).startOf("day");
    return { start, end: (start.isSame(dayjs(), "day") ? start.add(1, "day") : start).endOf("day") };
  }, [dayKey]);

  const { slots, minutes, useContracts, extraFrom, isLoading } = useDayPriceSlots(timePeriod, range.start, range.end);
  const { data: priceRange } = useGetSpotPriceRange({ timePeriod });
  const { data: scheduleDevices } = api.shelly.getScheduleDevices.useQuery(undefined, { enabled: status === "authenticated" });
  const { mutate: updatePrices, isLoading: isUpdating } = useUpdateSpotPrices();

  const current = isToday ? currentSlot(slots, now) : undefined;
  const settingsPriced = useContracts && view === "full" && slots.some((s) => s.source === "settings");
  const quick = date.isSame(today.subtract(1, "day"), "day")
    ? "yesterday"
    : isToday
      ? "today"
      : date.isSame(today.add(1, "day"), "day")
        ? "tomorrow"
        : "";
  const hasTomorrow = slots.some((s) => s.time.isSame(today.add(1, "day"), "day"));

  return (
    <div className="mx-auto flex flex-col gap-3 pb-8 text-white" style={{ width: "calc(100vw - 32px)", maxWidth: 896 }}>
      <div className="flex flex-wrap items-start justify-center gap-x-2">
        <PeriodBar
          value={quick}
          onChange={(v) => setDate(v === "yesterday" ? today.subtract(1, "day") : v === "tomorrow" ? today.add(1, "day") : today)}
          options={[
            { value: "yesterday", label: "Eilen" },
            { value: "today", label: "Tänään" },
            { value: "tomorrow", label: "Huomenna" },
          ]}
        />
        <div className="mb-2 flex flex-wrap items-center justify-center gap-2">
          <DayDatePicker value={date} onChange={(d) => d && setDate(d)} disabledNextDays={1} minDate={priceRange?.min} />
          {scheduleDevices && scheduleDevices.length > 0 && (
            <Button icon={<CalendarOutlined />} onClick={() => router.push("/consumptions/shelly/schedule")}>
              Shelly-ajastus
            </Button>
          )}
        </div>
        <PeriodBar
          value={view}
          onChange={(v) => setSettings({ ...settings, dayPriceView: v as PriceView })}
          options={[
            { value: "full", label: "Sähkön hinta" },
            { value: "spot", label: "Spot-hinta" },
          ]}
        />
        {view === "full" && (
          <div className="w-full text-center text-xs text-gray-400">
            {useContracts ? "Laskettu sopimuksesi mukaan" : "Laskettu omilla hinta-asetuksillasi"}
            {settingsPriced && " (ajoille ilman sopimusta omilla asetuksilla)"} ·{" "}
            <Link href="/settings/spotPrices" className="text-sky-300">
              Asetukset
            </Link>
          </div>
        )}
      </div>

      {isLoading ? (
        <div className="py-10 text-center text-gray-400">Ladataan…</div>
      ) : slots.length === 0 ? (
        <div className={`${spotCard} text-center text-gray-400`}>
          {date.isAfter(today) ? "Huomisen hinnat julkaistaan yleensä noin klo 14." : "Valitulle päivälle ei löytynyt hintoja."}
        </div>
      ) : (
        <>
          {current ? <NowCard slots={slots} current={current} view={view} now={now} /> : <DayCard slots={extraFrom ? slots.filter((s) => s.time.isBefore(extraFrom)) : slots} date={date} view={view} />}
          <div className={spotCard}>
            <div className="mb-2 flex items-center justify-between text-sm text-gray-300">
              <span className="first-letter:uppercase">
                {isToday ? `Tänään${hasTomorrow ? " ja huomenna" : ""}` : date.locale("fi").format("dddd D.M.")}
              </span>
              <span className="text-xs text-gray-500">{view === "full" ? "sähkön hinta" : "spot-hinta"}, c/kWh</span>
            </div>
            <PriceBars slots={slots} current={current} view={view} now={now} />
            {isToday && !hasTomorrow && (
              <div className="mt-1 text-sm text-gray-400">Huomisen hinnat julkaistaan yleensä noin klo 14.</div>
            )}
          </div>
          {!date.isBefore(today) && <CheapestTimes slots={slots} minutes={minutes} view={view} now={now} />}
          <SlotList slots={slots} current={current} view={view} now={now} extraFrom={extraFrom} />
        </>
      )}

      {status === "authenticated" && (
        <div className="text-right">
          <Button
            loading={isUpdating}
            icon={!isUpdating && <RedoOutlined />}
            onClick={() => updatePrices({ startTime: range.start, endTime: range.end, timePeriod })}
          >
            Hae hinnat uudelleen
          </Button>
        </div>
      )}
    </div>
  );
}
