"use client";

import { useEffect, useMemo, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import "dayjs/locale/fi";
import { api } from "@energyapp/trpc/react";
import PeriodBar from "@energyapp/app/_components/Navigation/period-bar";
import { DayDatePicker } from "@energyapp/app/_components/FormItems/antd-day-datepicker";
import { SolarComparison, SolarHourTable, SolarTotals, SolarWeatherStrip, dayTitle, solarCard } from "@energyapp/app/_components/Solar/solar-day";
import useUpdateSolarman from "@energyapp/app/_hooks/mutations/useUpdateSolarman";
import { TimePeriod } from "@energyapp/shared/enums";
import { SOLAR_TZ, buildSolarSlots } from "@energyapp/utils/solarDay";

/** PV production forecasts (PVForecast and CBase) next to measured production, one day at a time. */
export default function Page() {
  const today = dayjs().tz(SOLAR_TZ).startOf("day");
  const [date, setDate] = useState<Dayjs>(today);
  const dateKey = date.format("YYYY-MM-DD");
  const isToday = date.isSame(today, "day");

  const { data: range } = api.pvForecast.range.useQuery();
  const { data, isLoading } = api.pvForecast.day.useQuery({ date: dateKey }, { refetchInterval: 5 * 60 * 1000 });
  const slots = useMemo(() => buildSolarSlots(dateKey, data), [dateKey, data]);

  // Fetch the newest readings from Solarman when the page opens, as before.
  const { mutate: updateSolarman } = useUpdateSolarman();
  useEffect(() => {
    updateSolarman({ timePeriod: TimePeriod.PT1H });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const quick = date.isSame(today.subtract(1, "day"), "day")
    ? "yesterday"
    : isToday
      ? "today"
      : date.isSame(today.add(1, "day"), "day")
        ? "tomorrow"
        : "";

  return (
    <div className="mx-auto flex flex-col gap-3 pb-8 text-white" style={{ width: "calc(100vw - 32px)", maxWidth: 1024 }}>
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
        <div className="mb-2">
          <DayDatePicker
            value={date}
            onChange={(d) => d && setDate(dayjs(d).tz(SOLAR_TZ).startOf("day"))}
            minDate={range?.cbase.min ? dayjs(range.cbase.min) : undefined}
            maxDate={range?.pvForecast.max ? dayjs(range.pvForecast.max) : undefined}
          />
        </div>
      </div>

      {isLoading ? (
        <div className="text-center text-gray-400">Ladataan...</div>
      ) : (
        <>
          <div className={solarCard}>
            <div className="mb-2 text-sm text-gray-300">{dayTitle(date, isToday)} yhteensä</div>
            <SolarTotals slots={slots} isToday={isToday} />
          </div>
          <SolarComparison slots={slots} />
          <SolarHourTable slots={slots} isToday={isToday} />
          <SolarWeatherStrip slots={slots} isToday={isToday} />
        </>
      )}

      <div className="text-center text-xs text-gray-500">
        Uusi ennuste: säädata{" "}
        <a className="underline" href="https://en.ilmatieteenlaitos.fi/open-data" target="_blank" rel="noopener noreferrer">
          Ilmatieteen laitos
        </a>{" "}
        ja{" "}
        <a className="underline" href="https://open-meteo.com/" target="_blank" rel="noopener noreferrer">
          Open-Meteo
        </a>{" "}
        (CC BY 4.0) ·{" "}
        <a className="underline" href="https://cbase.fi/" target="_blank" rel="noopener noreferrer">
          CBase
        </a>
      </div>
    </div>
  );
}
