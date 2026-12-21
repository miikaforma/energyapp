"use client";

import { Button } from "antd";
import { RedoOutlined } from "@ant-design/icons";
import dayjs, { type Dayjs } from "dayjs";
import { useMemo, useState } from "react";
import isSameOrAfter from "dayjs/plugin/isSameOrAfter";
import isSameOrBefore from "dayjs/plugin/isSameOrBefore";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import "dayjs/locale/fi";
import { TimePeriod } from "@energyapp/shared/enums";
import { YearDatePicker } from "@energyapp/app/_components/FormItems/antd-year-datepicker";
import { MonthDatePicker } from "@energyapp/app/_components/FormItems/antd-month-datepicker";
import { YearRangeDatePicker } from "@energyapp/app/_components/FormItems/antd-year-range-datepicker";
import { useSession } from "next-auth/react";
import useGetSpotPrices from "@energyapp/app/_hooks/queries/useGetSpotPrices";
import useUpdateSpotPrices from "@energyapp/app/_hooks/mutations/useUpdateSpotPrices";
import useGetSpotPriceRange from "@energyapp/app/_hooks/queries/useGetSpotPriceRange";
import { useSearchParams } from "next/navigation";
import SpotPriceDayPage from "./spot-price-day-page";
import {
  PeriodBars,
  PeriodList,
  PeriodSummary,
  type PeriodKind,
  type PeriodPrice,
} from "@energyapp/app/_components/SpotPrice/period-view";

dayjs.extend(isSameOrAfter);
dayjs.extend(isSameOrBefore);
dayjs.extend(utc);
dayjs.extend(timezone);

type SpotPricePageProps = {
  timePeriod: TimePeriod;
};

const getDefaultStartDate = (timePeriod: TimePeriod, dateQuery?: Dayjs) => {
  switch (timePeriod) {
    case TimePeriod.PT15M:
    case TimePeriod.PT1H:
      if (dateQuery) {
        return dateQuery.hour(0).minute(0).second(0).millisecond(0);
      }
      return dayjs().hour(0).minute(0).second(0).millisecond(0);
    case TimePeriod.P1D:
      return dayjs()
        .startOf("month")
        .hour(0)
        .minute(0)
        .second(0)
        .millisecond(0);
    case TimePeriod.P1M:
      return dayjs().startOf("year").hour(0).minute(0).second(0).millisecond(0);
    case TimePeriod.P1Y:
      return dayjs()
        .add(-5, "year")
        .startOf("year")
        .hour(0)
        .minute(0)
        .second(0)
        .millisecond(0);
    default:
      return dayjs().add(-1, "day").hour(0).minute(0).second(0).millisecond(0);
  }
};

const getDefaultEndDate = (timePeriod: TimePeriod, dateQuery?: Dayjs) => {
  switch (timePeriod) {
    case TimePeriod.PT15M:
    case TimePeriod.PT1H:
      if (dateQuery) {
        return dateQuery.hour(23).minute(59).second(59).millisecond(999);
      }
      return dayjs().hour(23).minute(59).second(59).millisecond(999);
    case TimePeriod.P1D:
      return dayjs()
        .endOf("month")
        .hour(23)
        .minute(59)
        .second(59)
        .millisecond(999);
    case TimePeriod.P1M:
      return dayjs()
        .endOf("year")
        .hour(23)
        .minute(59)
        .second(59)
        .millisecond(999);
    case TimePeriod.P1Y:
      return dayjs()
        .endOf("year")
        .hour(23)
        .minute(59)
        .second(59)
        .millisecond(999);
    default:
      return dayjs()
        .add(-1, "day")
        .hour(23)
        .minute(59)
        .second(59)
        .millisecond(999);
  }
};


/** Tunti and 15 min use the day view; Päivä, Kuukausi and Vuosi this page (spot prices only). */
export default function SpotPricePage({ timePeriod }: SpotPricePageProps) {
  if (timePeriod === TimePeriod.PT15M || timePeriod === TimePeriod.PT1H) {
    return <SpotPriceDayPage timePeriod={timePeriod} />;
  }
  return <PeriodSpotPricePage timePeriod={timePeriod} />;
}

function PeriodSpotPricePage({ timePeriod }: SpotPricePageProps) {
  const kind = timePeriod as PeriodKind;
  const dateQuery = useSearchParams().get("date");
  const { data: session } = useSession();
  const [startDate, setStartDate] = useState(getDefaultStartDate(timePeriod, dateQuery ? dayjs(dateQuery) : undefined));
  const [endDate, setEndDate] = useState(getDefaultEndDate(timePeriod, dateQuery ? dayjs(dateQuery) : undefined));
  const now = useMemo(() => dayjs(), [startDate, endDate]);

  const { data: spotPriceRange } = useGetSpotPriceRange({ timePeriod });
  const { data: spotResponse, isLoading } = useGetSpotPrices({ timePeriod, startTime: startDate, endTime: endDate });
  const { mutate: updateSpotPrices, isLoading: isUpdating } = useUpdateSpotPrices();

  const prices: PeriodPrice[] = useMemo(
    () =>
      (spotResponse?.prices ?? [])
        .filter((p) => p.time)
        .map((p) => ({ time: dayjs(p.time), withTax: p.price_with_tax, noTax: p.price }))
        // Nord Pool also publishes the first hour after tomorrow; one hour isn't a day's average.
        .filter((p) => timePeriod !== TimePeriod.P1D || !p.time.isAfter(now.add(1, "day").endOf("day"))),
    [spotResponse, timePeriod, now],
  );

  const onDateChange = (date: string | number | Dayjs | Date | null | undefined) => {
    const unit = timePeriod === TimePeriod.P1D ? "month" : "year";
    setStartDate(dayjs(date).startOf(unit));
    setEndDate(dayjs(date).endOf(unit));
  };

  const onDateRangeChange = (start: Dayjs, end: Dayjs) => {
    setStartDate(dayjs(start).startOf("year"));
    setEndDate(dayjs(end).endOf("year"));
  };

  const title =
    timePeriod === TimePeriod.P1D
      ? (s => s.charAt(0).toUpperCase() + s.slice(1))(startDate.locale("fi").format("MMMM YYYY"))
      : timePeriod === TimePeriod.P1M
        ? startDate.format("YYYY")
        : `${startDate.format("YYYY")}–${endDate.format("YYYY")}`;

  const picker = () => {
    switch (timePeriod) {
      case TimePeriod.P1D:
        return <MonthDatePicker value={startDate} onChange={onDateChange} minDate={spotPriceRange?.min} />;
      case TimePeriod.P1M:
        return <YearDatePicker value={startDate} onChange={onDateChange} minDate={spotPriceRange?.min} />;
      default:
        return (
          <YearRangeDatePicker
            startYear={startDate}
            endYear={endDate}
            onChange={onDateRangeChange}
            minDate={spotPriceRange?.min}
          />
        );
    }
  };

  return (
    <div className="mx-auto flex flex-col gap-3 pb-8 text-white" style={{ width: "calc(100vw - 32px)", maxWidth: 896 }}>
      <div className="flex justify-center">{picker()}</div>
      {isLoading ? (
        <div className="py-8 text-center text-gray-400">Ladataan…</div>
      ) : prices.length === 0 ? (
        <div className="py-8 text-center text-gray-400">Valitulle aikavälille ei löytynyt hintoja.</div>
      ) : (
        <>
          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <PeriodSummary prices={prices} kind={kind} title={title} now={now} />
            <PeriodBars prices={prices} kind={kind} now={now} />
          </div>
          <PeriodList prices={prices} kind={kind} now={now} />
        </>
      )}
      {session && (
        <div className="flex justify-end">
          <Button
            loading={isUpdating}
            icon={!isUpdating && <RedoOutlined />}
            onClick={() => updateSpotPrices({ startTime: startDate, endTime: endDate, timePeriod })}
          >
            Hae hinnat uudelleen
          </Button>
        </div>
      )}
    </div>
  );
}
