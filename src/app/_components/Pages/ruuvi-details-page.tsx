"use client";

import { useMemo, useRef, useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { useParams, usePathname, useRouter, useSearchParams } from "next/navigation";
import { Button, DatePicker } from "antd";
import { Avatar, ButtonBase } from "@mui/material";
import { CalendarOutlined, CaretLeftFilled, CaretRightFilled, DashboardOutlined, FilterOutlined, LineChartOutlined } from "@ant-design/icons";
import useGetRuuviRange from "@energyapp/app/_hooks/queries/ruuvi/useGetRuuviRange";
import { TimePeriod } from "@energyapp/shared/enums";
import useGetRuuviDetails from "@energyapp/app/_hooks/queries/ruuvi/useGetRuuviDetails";
import useGetRuuviDevice from "@energyapp/app/_hooks/queries/ruuvi/useGetRuuviDevice";
import useGetRuuviDevicesWithInfo from "@energyapp/app/_hooks/queries/ruuvi/useGetRuuviDevicesWithInfo";
import { useRuuviViewStore, type RuuviView } from "@energyapp/app/_stores/ruuvi/ruuviView";
import { getPictureUrl } from "@energyapp/utils/ruuviHelpers";
import {
  latestFromSeries,
  measuredMetrics,
  RUUVI_STALE_MINUTES,
  toRuuviLatest,
  toRuuviSeries,
  type RuuviLatest,
} from "@energyapp/utils/ruuviSeries";
import RuuviImageUpload from "../RuuviImageUpload";
import PeriodBar from "../Navigation/period-bar";
import { ChartsView, DailyView, DashboardView } from "../Ruuvi/device-views";
import { RuuviAlertButton, RuuviAlertBadges } from "../Ruuvi/alert-rules";

dayjs.extend(utc);
dayjs.extend(timezone);

const RANGES = [
  { hours: 24, label: "24 h" },
  { hours: 72, label: "3 vrk" },
  { hours: 168, label: "7 vrk" },
  { hours: 336, label: "14 vrk" },
  { hours: 720, label: "30 vrk" },
];

/** The daily view always shows two weeks. */
const DAILY_HOURS = 336;

const ago = (time?: Dayjs) => {
  if (!time) return "ei tietoa";
  const minutes = dayjs().diff(time, "minute");
  if (minutes < 2) return "juuri nyt";
  if (minutes < 60) return `${minutes} min sitten`;
  if (minutes < 48 * 60) return `${Math.floor(minutes / 60)} h ${minutes % 60} min sitten`;
  return time.tz("Europe/Helsinki").format("D.M. HH:mm");
};

function Header({ deviceId, name, picture, latest }: { deviceId: string; name?: string | null; picture?: string; latest: RuuviLatest }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const stale = latest.time ? dayjs().diff(latest.time, "minute") > RUUVI_STALE_MINUTES : true;
  return (
    <div className="flex items-center gap-3 text-left">
      <button
        onClick={() => router.push("/statistics/ruuvi")}
        className="rounded-full px-2 py-1 text-xl text-gray-300 hover:bg-white/10"
        aria-label="Takaisin laitevalintaan"
      >
        ←
      </button>
      <RuuviImageUpload deviceId={deviceId} inputRef={inputRef} />
      <ButtonBase
        aria-label="Vaihda kuva"
        title="Vaihda kuva"
        sx={{ borderRadius: "50%" }}
        onClick={() => inputRef.current?.click()}
      >
        <Avatar src={picture} alt={name ?? ""} sx={{ width: 56, height: 56 }} />
      </ButtonBase>
      <div className="min-w-0">
        <div className="truncate text-xl font-semibold">{name ?? "Ruuvi"}</div>
        <div className={`flex flex-wrap items-center gap-x-1.5 text-xs ${stale ? "text-amber-300" : "text-gray-400"}`}>
          <span className={`h-2 w-2 rounded-full ${stale ? "bg-amber-400" : "bg-emerald-400"}`} />
          Päivitetty {ago(latest.time)}
          {latest.battery != null && <span className="text-gray-500">· paristo {latest.battery.toFixed(2)} V</span>}
        </div>
        <RuuviAlertBadges deviceId={deviceId} />
      </div>
      <RuuviAlertButton deviceId={deviceId} name={name} />
    </div>
  );
}

/**
 * Back in time: `?end=YYYY-MM-DD` shows the range that ends at the end of that
 * day (Helsinki). Without it the range ends now. Not remembered, so the page
 * always opens on the latest values.
 */
function useEndDay() {
  const router = useRouter();
  const pathname = usePathname();
  const param = useSearchParams().get("end");
  const endDay = useMemo(() => {
    const d = param ? dayjs.tz(param, "Europe/Helsinki") : undefined;
    return d?.isValid() && d.isBefore(dayjs().tz("Europe/Helsinki").startOf("day")) ? d.endOf("day") : undefined;
  }, [param]);
  const setEndDay = (day?: Dayjs) => {
    const today = dayjs().tz("Europe/Helsinki").startOf("day");
    const keep = day && day.tz("Europe/Helsinki").startOf("day").isBefore(today);
    router.replace(keep ? `${pathname}?end=${day.tz("Europe/Helsinki").format("YYYY-MM-DD")}` : pathname, { scroll: false });
  };
  return { endDay, setEndDay };
}

function DateNavigation({
  endDay,
  setEndDay,
  rangeHours,
}: {
  endDay?: Dayjs;
  setEndDay: (day?: Dayjs) => void;
  rangeHours: number;
}) {
  const { data: range } = useGetRuuviRange({ timePeriod: TimePeriod.PT15M });
  const days = Math.max(1, Math.round(rangeHours / 24));
  const today = dayjs().tz("Europe/Helsinki").startOf("day");
  const shown = endDay ?? today.endOf("day");
  const min = range?.min ? dayjs(range.min) : undefined;
  const previous = shown.subtract(days, "day");
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <Button
        type="text"
        icon={<CaretLeftFilled />}
        aria-label="Aiempi jakso"
        disabled={min ? previous.isBefore(min, "day") : false}
        onClick={() => setEndDay(previous)}
      />
      <DatePicker
        value={endDay ?? null}
        placeholder="Nyt"
        format="D.M.YYYY"
        allowClear
        inputReadOnly
        minDate={min}
        maxDate={today}
        onChange={(d) => setEndDay(d ?? undefined)}
        style={{ width: 150 }}
      />
      <Button
        type="text"
        icon={<CaretRightFilled />}
        aria-label="Seuraava jakso"
        disabled={!endDay}
        onClick={() => setEndDay(shown.add(days, "day"))}
      />
      {endDay && (
        <Button size="small" onClick={() => setEndDay(undefined)}>
          Nyt
        </Button>
      )}
    </div>
  );
}

export default function RuuviDetailsPage() {
  const deviceId = useParams().deviceId?.toString() ?? "";
  const { view, hours, setView, setHours } = useRuuviViewStore();
  const rangeHours = view === "daily" ? DAILY_HOURS : hours;
  const { endDay, setEndDay } = useEndDay();
  // The date row is hidden until the history button is pressed; a chosen date keeps it open.
  const [showHistory, setShowHistory] = useState(false);
  const historyOpen = showHistory || Boolean(endDay);
  // Rounded to the minute so the query key stays stable between renders.
  const endTime = useMemo(() => (endDay ? endDay.add(1, "millisecond") : undefined), [endDay]);
  const startTime = useMemo(
    () => (endTime ? endTime.subtract(rangeHours, "hour") : dayjs().subtract(rangeHours, "hour").startOf("minute")),
    [rangeHours, endTime],
  );

  const { data: device } = useGetRuuviDevice({ id: deviceId });
  const { data: devices } = useGetRuuviDevicesWithInfo({ enabled: true });
  const { data: rows, isLoading } = useGetRuuviDetails({
    timePeriod: rangeHours <= 24 ? TimePeriod.PT5M : TimePeriod.PT15M,
    startTime,
    endTime,
    id: deviceId,
  });

  const series = useMemo(() => toRuuviSeries((rows ?? []) as unknown as Record<string, unknown>[]), [rows]);
  const live = toRuuviLatest(devices?.find((d) => d.accessId === deviceId)?.latestData as Record<string, unknown> | null | undefined);
  // In the past, "now" is the end of the chosen range.
  const latest = useMemo(() => (endDay ? latestFromSeries(series) : live), [endDay, series, live]);
  const metrics = measuredMetrics(series, latest);

  return (
    <div className="mx-auto flex flex-col gap-3 pb-24" style={{ width: "calc(100vw - 32px)", maxWidth: 1024 }}>
      <Header deviceId={deviceId} name={device?.accessName} picture={getPictureUrl(device?.customData)} latest={live} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PeriodBar
          value={view}
          onChange={(v) => setView(v as RuuviView)}
          options={[
            { value: "dashboard", label: "Mittaritaulu", short: "Taulu", icon: <DashboardOutlined /> },
            { value: "charts", label: "Kuvaajat", icon: <LineChartOutlined /> },
            { value: "daily", label: "Päivittäin", short: "Päivät", icon: <CalendarOutlined /> },
          ]}
        />
        {/* The range keeps its place; only the history button goes to the right end. */}
        <div className="flex flex-1 items-start justify-between gap-2 sm:flex-none">
          {view !== "daily" ? (
            <PeriodBar
              value={String(hours)}
              onChange={(v) => setHours(Number(v))}
              options={RANGES.map((r) => ({ value: String(r.hours), label: r.label }))}
            />
          ) : (
            <span />
          )}
          <button
            type="button"
            aria-label="Näytä aiempi ajanjakso"
            aria-expanded={historyOpen}
            title="Aiemmat mittaukset"
            onClick={() => {
              // With a date chosen, the button goes back to the latest values and closes the row.
              if (endDay) setEndDay(undefined);
              setShowHistory(endDay ? false : !showHistory);
            }}
            className={`relative mb-3 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-base transition ${
              historyOpen ? "bg-white/20 text-white" : "bg-black text-gray-400 hover:text-white"
            }`}
          >
            <FilterOutlined />
            {endDay && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-amber-400" />}
          </button>
        </div>
      </div>
      {historyOpen && <DateNavigation endDay={endDay} setEndDay={setEndDay} rangeHours={rangeHours} />}
      {endDay && (
        <div className="-mt-2 text-center text-xs text-amber-300">
          Näytetään {startTime.tz("Europe/Helsinki").format("D.M.YYYY HH:mm")} – {endDay.format("D.M.YYYY")} loppuun
        </div>
      )}
      {isLoading ? (
        <div className="py-10 text-center text-gray-400">Ladataan…</div>
      ) : metrics.length === 0 ? (
        <div className="py-10 text-center text-gray-400">Ei mittauksia valitulta ajalta.</div>
      ) : view === "charts" ? (
        <ChartsView series={series} latest={latest} metrics={metrics} />
      ) : view === "daily" ? (
        <DailyView series={series} latest={latest} metrics={metrics} asOf={endDay} />
      ) : (
        <DashboardView series={series} latest={latest} metrics={metrics} />
      )}
    </div>
  );
}
