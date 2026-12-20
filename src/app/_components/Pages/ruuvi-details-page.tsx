"use client";

import { useMemo, useRef } from "react";
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { useParams, useRouter } from "next/navigation";
import { Avatar, ButtonBase } from "@mui/material";
import { CalendarOutlined, DashboardOutlined, LineChartOutlined } from "@ant-design/icons";
import { TimePeriod } from "@energyapp/shared/enums";
import useGetRuuviDetails from "@energyapp/app/_hooks/queries/ruuvi/useGetRuuviDetails";
import useGetRuuviDevice from "@energyapp/app/_hooks/queries/ruuvi/useGetRuuviDevice";
import useGetRuuviDevicesWithInfo from "@energyapp/app/_hooks/queries/ruuvi/useGetRuuviDevicesWithInfo";
import { useRuuviViewStore, type RuuviView } from "@energyapp/app/_stores/ruuvi/ruuviView";
import { getPictureUrl } from "@energyapp/utils/ruuviHelpers";
import {
  measuredMetrics,
  RUUVI_STALE_MINUTES,
  toRuuviLatest,
  toRuuviSeries,
  type RuuviLatest,
} from "@energyapp/utils/ruuviSeries";
import RuuviImageUpload from "../RuuviImageUpload";
import PeriodBar from "../Navigation/period-bar";
import { ChartsView, DailyView, DashboardView } from "../Ruuvi/device-views";

dayjs.extend(utc);
dayjs.extend(timezone);

const RANGES = [
  { hours: 24, label: "24 h" },
  { hours: 72, label: "3 vrk" },
  { hours: 168, label: "7 vrk" },
  { hours: 336, label: "14 vrk" },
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
      </div>
    </div>
  );
}

export default function RuuviDetailsPage() {
  const deviceId = useParams().deviceId?.toString() ?? "";
  const { view, hours, setView, setHours } = useRuuviViewStore();
  const rangeHours = view === "daily" ? DAILY_HOURS : hours;
  // Rounded to the minute so the query key stays stable between renders.
  const startTime = useMemo(() => dayjs().subtract(rangeHours, "hour").startOf("minute"), [rangeHours]);

  const { data: device } = useGetRuuviDevice({ id: deviceId });
  const { data: devices } = useGetRuuviDevicesWithInfo({ enabled: true });
  const { data: rows, isLoading } = useGetRuuviDetails({
    timePeriod: rangeHours <= 24 ? TimePeriod.PT5M : TimePeriod.PT15M,
    startTime,
    id: deviceId,
  });

  const series = useMemo(() => toRuuviSeries((rows ?? []) as unknown as Record<string, unknown>[]), [rows]);
  const latest = toRuuviLatest(devices?.find((d) => d.accessId === deviceId)?.latestData as Record<string, unknown> | null | undefined);
  const metrics = measuredMetrics(series, latest);

  return (
    <div className="mx-auto flex flex-col gap-4 pb-24" style={{ width: "calc(100vw - 32px)", maxWidth: 1024 }}>
      <Header deviceId={deviceId} name={device?.accessName} picture={getPictureUrl(device?.customData)} latest={latest} />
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
        {view !== "daily" && (
          <PeriodBar
            value={String(hours)}
            onChange={(v) => setHours(Number(v))}
            options={RANGES.map((r) => ({ value: String(r.hours), label: r.label }))}
          />
        )}
      </div>
      {isLoading ? (
        <div className="py-10 text-center text-gray-400">Ladataan…</div>
      ) : metrics.length === 0 ? (
        <div className="py-10 text-center text-gray-400">Ei mittauksia valitulta ajalta.</div>
      ) : view === "charts" ? (
        <ChartsView series={series} latest={latest} metrics={metrics} />
      ) : view === "daily" ? (
        <DailyView series={series} latest={latest} metrics={metrics} />
      ) : (
        <DashboardView series={series} latest={latest} metrics={metrics} />
      )}
    </div>
  );
}
