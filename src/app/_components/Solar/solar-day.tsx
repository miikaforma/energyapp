"use client";

import { useState } from "react";
import { Chart } from "react-chartjs-2";
import {
  Chart as ChartJS,
  BarController,
  BarElement,
  CategoryScale,
  Filler,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
  type ChartData,
  type ChartOptions,
  type Plugin,
} from "chart.js";
import dayjs, { type Dayjs } from "dayjs";
import PeriodBar from "@energyapp/app/_components/Navigation/period-bar";
import {
  SOLAR_TZ,
  daylightHours,
  endedSlots,
  forecastDiffPercent,
  solarEnergy,
  toHours,
  type SolarSeries,
  type SolarSlot,
} from "@energyapp/utils/solarDay";

ChartJS.register(BarController, BarElement, CategoryScale, Filler, Legend, LineController, LineElement, LinearScale, PointElement, Tooltip);

export const solarCard = "rounded-2xl bg-white/5 p-3 text-left ring-1 ring-white/10 sm:p-4";

const COLOR: Record<SolarSeries, string> = { pvf: "#facc15", cbase: "#60a5fa", actual: "#fb923c" };
const NAME: Record<SolarSeries, string> = { pvf: "Uusi ennuste", cbase: "CBase", actual: "Toteutunut" };
const SERIES: SolarSeries[] = ["pvf", "cbase", "actual"];

const fmt = (n: number, d = 1) => n.toLocaleString("fi-FI", { minimumFractionDigits: d, maximumFractionDigits: d });
const formatKwh = (n: number | null) => (n == null ? "–" : `${fmt(n, n < 10 ? 2 : 1)} kWh`);
export const formatPower = (w: number | null | undefined) =>
  w == null ? "–" : w >= 1000 ? `${fmt(w / 1000, 2)} kW` : `${Math.round(w)} W`;

/** The day's kWh per series; each forecast's difference from production (today: up to now). */
export function SolarTotals({ slots, isToday }: { slots: SolarSlot[]; isToday: boolean }) {
  const compared = isToday ? endedSlots(slots, dayjs()) : slots;
  const produced = solarEnergy(compared, "actual");
  return (
    <div className="grid grid-cols-3 gap-2">
      {SERIES.map((k) => {
        const diff = k === "actual" ? null : forecastDiffPercent(solarEnergy(compared, k), produced);
        return (
          <div key={k} className="min-w-0">
            <div className="flex items-center gap-1 text-xs text-gray-400">
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: COLOR[k] }} />
              <span className="truncate">{NAME[k]}</span>
            </div>
            <div className="text-xl font-semibold tabular-nums" style={{ color: COLOR[k] }}>
              {formatKwh(solarEnergy(slots, k))}
            </div>
            {diff != null && (
              <div className={`text-xs tabular-nums ${Math.abs(diff) < 15 ? "text-green-400" : "text-amber-400"}`}>
                {diff > 0 ? "+" : ""}
                {Math.round(diff)} % {isToday ? "tähän mennessä" : "toteutuneesta"}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

const nowLine = (index: number | null): Plugin<"bar" | "line"> => ({
  id: "solarNowLine",
  afterDatasetsDraw(chart) {
    if (index == null) return;
    const x = chart.scales.x?.getPixelForValue(index);
    if (x === undefined) return;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.5)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.restore();
  },
});

/** Measured production as bars and both forecasts as lines, in mean power. */
function SolarChart({ slots, show }: { slots: SolarSlot[]; show: Record<SolarSeries, boolean> }) {
  const now = dayjs();
  const nowIndex = slots.findIndex((s, i) => !now.isBefore(s.time) && (i === slots.length - 1 || now.isBefore(slots[i + 1]!.time)));
  const quarterHours = slots.length > 30;
  const data: ChartData<"bar" | "line"> = {
    labels: slots.map((s) => s.time.tz(SOLAR_TZ).format("HH:mm")),
    datasets: [
      ...(show.actual
        ? [{ type: "bar" as const, label: NAME.actual, data: slots.map((s) => s.actual), backgroundColor: "rgba(251,146,60,0.55)", borderRadius: 2, barPercentage: 1, categoryPercentage: 0.9, order: 3 }]
        : []),
      ...(show.pvf
        ? [{ type: "line" as const, label: NAME.pvf, data: slots.map((s) => s.pvf), borderColor: COLOR.pvf, backgroundColor: "rgba(250,204,21,0.12)", fill: true, borderWidth: 2, pointRadius: 0, tension: 0.3, order: 1 }]
        : []),
      ...(show.cbase
        ? [{ type: "line" as const, label: NAME.cbase, data: slots.map((s) => s.cbase), borderColor: COLOR.cbase, borderDash: [5, 4], borderWidth: 2, pointRadius: 0, stepped: quarterHours ? ("middle" as const) : false, order: 2 }]
        : []),
    ],
  };
  const options: ChartOptions<"bar" | "line"> = {
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${formatPower(c.raw as number | null)}` } },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          color: "#9ca3af",
          autoSkip: false,
          maxRotation: 0,
          callback: (_v, i) => {
            const t = slots[i]?.time.tz(SOLAR_TZ);
            return t && t.minute() === 0 && t.hour() % 3 === 0 ? t.format("H") : "";
          },
        },
      },
      y: { beginAtZero: true, grid: { color: "rgba(255,255,255,0.08)" }, ticks: { color: "#9ca3af", callback: (v) => formatPower(Number(v)) } },
    },
  };
  return (
    <div style={{ height: 240 }}>
      <Chart type="bar" data={data} options={options} plugins={[nowLine(nowIndex >= 0 ? nowIndex : null)]} />
    </div>
  );
}

/** The chart card: a toggle per series and a 15 min / hour switch. */
export function SolarComparison({ slots }: { slots: SolarSlot[] }) {
  const [resolution, setResolution] = useState("PT15M");
  const [show, setShow] = useState<Record<SolarSeries, boolean>>({ pvf: true, cbase: true, actual: true });
  return (
    <div className={solarCard}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1">
          {SERIES.map((k) => (
            <button
              key={k}
              onClick={() => setShow({ ...show, [k]: !show[k] })}
              aria-pressed={show[k]}
              className={`flex items-center gap-1 rounded-full px-2 py-0.5 text-xs ring-1 ${show[k] ? "bg-white/10 ring-white/20" : "opacity-40 ring-white/10"}`}
            >
              <span className="h-2 w-2 rounded-full" style={{ background: COLOR[k] }} />
              {NAME[k]}
            </button>
          ))}
        </div>
        <PeriodBar
          value={resolution}
          onChange={setResolution}
          options={[
            { value: "PT15M", label: "15 min" },
            { value: "PT1H", label: "Tunti" },
          ]}
          style={{ marginBottom: 0 }}
        />
      </div>
      <SolarChart slots={resolution === "PT1H" ? toHours(slots) : slots} show={show} />
    </div>
  );
}

/** Hour by hour: both forecasts and production side by side (mean power = Wh in the hour). */
export function SolarHourTable({ slots, isToday }: { slots: SolarSlot[]; isToday: boolean }) {
  const hours = toHours(slots).filter((h) => (h.pvf ?? 0) > 0.5 || (h.cbase ?? 0) > 0.5 || (h.actual ?? 0) > 0.5);
  const currentHour = isToday ? Math.floor(Date.now() / 3_600_000) : null;
  const grid = "grid grid-cols-[3rem_1fr_1fr_1fr] gap-2";
  return (
    <div className={solarCard}>
      <div className={`${grid} mb-1 text-xs text-gray-400`}>
        <span>Tunti</span>
        {SERIES.map((k) => (
          <span key={k} className="text-right" style={{ color: COLOR[k] }}>
            {k === "pvf" ? "Uusi" : NAME[k]}
          </span>
        ))}
      </div>
      {hours.length === 0 && <div className="text-sm text-gray-400">Ei tuotantoa tälle päivälle.</div>}
      {hours.map((h) => (
        <div
          key={h.time.valueOf()}
          className={`${grid} rounded px-1 py-0.5 text-sm tabular-nums ${currentHour === Math.floor(h.time.valueOf() / 3_600_000) ? "bg-white/10" : ""}`}
        >
          <span className="text-gray-300">{h.time.tz(SOLAR_TZ).format("HH")}</span>
          <span className="text-right">{formatPower(h.pvf)}</span>
          <span className="text-right text-gray-300">{formatPower(h.cbase)}</span>
          <span className="text-right">{formatPower(h.actual)}</span>
        </div>
      ))}
      <div className="mt-2 text-xs text-gray-500">Keskiteho tunnin aikana (= Wh tunnissa).</div>
    </div>
  );
}

const cloudIcon = (c: number | null) => (c == null ? "·" : c < 20 ? "☀️" : c < 60 ? "⛅" : c < 90 ? "🌥️" : "☁️");

/** Cloud cover, temperature, radiation and forecast power for each daylight hour (new forecast only). */
export function SolarWeatherStrip({ slots, isToday }: { slots: SolarSlot[]; isToday: boolean }) {
  const hours = daylightHours(slots).filter((h) => h.cloud != null || h.temp != null);
  const currentHour = isToday ? dayjs().tz(SOLAR_TZ).hour() : null;
  return (
    <div className={solarCard}>
      <div className="mb-2 text-sm text-gray-300">Sää tunneittain</div>
      {hours.length === 0 ? (
        <div className="text-sm text-gray-400">Uusi ennuste ei kata tätä päivää.</div>
      ) : (
        <div className="flex gap-1 overflow-x-auto pb-1 [scrollbar-width:thin]">
          {hours.map((h) => (
            <div
              key={h.time.valueOf()}
              className={`flex w-14 shrink-0 flex-col items-center rounded-lg py-1 text-xs tabular-nums ${currentHour === h.time.tz(SOLAR_TZ).hour() ? "bg-white/15" : "bg-white/5"}`}
            >
              <span className="text-gray-400">{h.time.tz(SOLAR_TZ).format("HH")}</span>
              <span className="text-lg leading-6">{cloudIcon(h.cloud)}</span>
              <span className="text-gray-300">{h.cloud == null ? "–" : `${Math.round(h.cloud)} %`}</span>
              <span>{h.temp == null ? "–" : `${fmt(h.temp, 0)}°`}</span>
              <span className="text-gray-500">{h.ghi == null ? "–" : Math.round(h.ghi)}</span>
              <span className="font-semibold" style={{ color: COLOR.pvf }}>{formatPower(h.pvf)}</span>
            </div>
          ))}
        </div>
      )}
      <div className="mt-2 text-xs text-gray-500">Pilvisyys, lämpötila, säteily (W/m²) ja ennustettu teho.</div>
    </div>
  );
}

export const dayTitle = (date: Dayjs, isToday: boolean) => (isToday ? "Tänään" : date.locale("fi").format("dd D.M."));
