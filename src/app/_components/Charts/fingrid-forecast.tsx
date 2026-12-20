"use client";

import { type ReactNode } from "react";
import { Line } from "react-chartjs-2";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  Filler,
  Tooltip,
  Legend,
  type ChartOptions,
  type Plugin,
} from "chart.js";
import useMediaQuery from "@mui/material/useMediaQuery";
import { type ForecastHour, type FingridNow } from "@energyapp/utils/fingridOverview";
import { fingridCard, formatMW, formatPercent } from "@energyapp/app/_components/Descriptions/fingrid-now";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

/** The "nyt" line at the start of the forecast. */
const nowLine: Plugin<"line"> = {
  id: "fingridNowLine",
  afterDatasetsDraw(chart) {
    const x = chart.scales.x?.getPixelForValue(0);
    if (x === undefined) return;
    const { top, bottom } = chart.chartArea;
    const ctx = chart.ctx;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.6)";
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
    ctx.fillStyle = "rgba(255,255,255,0.8)";
    ctx.font = "11px sans-serif";
    ctx.fillText("nyt", x + 4, top + 10);
    ctx.restore();
  },
};

const local = (hour: ForecastHour) => hour.time.tz("Europe/Helsinki");

/** Consumption, production and wind forecasts as far as they reach. */
export function FingridForecastChart({ hours }: { hours: ForecastHour[] }) {
  const narrow = useMediaQuery("(max-width:639px)");
  if (hours.length === 0) {
    return <div className={`${fingridCard} text-sm text-gray-400`}>Ennusteita ei ole saatavilla.</div>;
  }
  const step = narrow ? 12 : 6;
  const options: ChartOptions<"line"> = {
    responsive: true,
    maintainAspectRatio: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { labels: { color: "#e5e7eb", boxWidth: 12 } },
      tooltip: {
        callbacks: {
          title: (items) => (items[0] ? local(hours[items[0].dataIndex]!).format("D.M. [klo] HH") : ""),
          label: (item) => `${item.dataset.label}: ${item.parsed.y === null ? "–" : formatMW(item.parsed.y)}`,
        },
      },
    },
    scales: {
      x: {
        ticks: {
          color: "#9ca3af",
          maxRotation: 0,
          autoSkip: false,
          // Every 6 (phone: 12) hours, the date at midnight.
          callback: (_value, index) => {
            const time = local(hours[index]!);
            if (time.hour() === 0) return time.format("D.M.");
            return time.hour() % step === 0 ? time.format("HH") : "";
          },
        },
        grid: {
          color: (context) =>
            hours[context.index] && local(hours[context.index]!).hour() === 0 ? "rgba(255,255,255,0.25)" : "rgba(255,255,255,0.04)",
        },
      },
      y: {
        ticks: { color: "#9ca3af", callback: (value) => `${Number(value) / 1000} GW` },
        grid: { color: "rgba(255,255,255,0.08)" },
      },
    },
    elements: { point: { radius: 0 }, line: { tension: 0.3, borderWidth: 2 } },
  };

  return (
    <div className={fingridCard}>
      <div className="mb-2 text-sm text-gray-300">Ennuste {local(hours[hours.length - 1]!).format("D.M.")} asti</div>
      <div className="h-64">
        <Line
          options={options}
          plugins={[nowLine]}
          data={{
            labels: hours.map((hour) => local(hour).format("HH")),
            datasets: [
              { label: "Kulutus", data: hours.map((h) => h.consumption ?? null), borderColor: "#fda4af" },
              { label: "Tuotanto", data: hours.map((h) => h.production ?? null), borderColor: "#6ee7b7" },
              {
                label: "Tuulivoima",
                data: hours.map((h) => h.wind ?? null),
                borderColor: "#7dd3fc",
                backgroundColor: "rgba(125,211,252,0.12)",
                fill: "origin",
                borderDash: [5, 4],
              },
            ],
          }}
        />
      </div>
    </div>
  );
}

const Note = ({ children }: { children: ReactNode }) => <div className="rounded-lg bg-white/5 px-3 py-2">{children}</div>;

/** Short highlights of the forecast. */
export function FingridForecastNotes({ hours, now }: { hours: ForecastHour[]; now?: FingridNow }) {
  const at = (hour: ForecastHour) =>
    local(hour).isSame(local(hours[0]!), "day") ? `klo ${local(hour).format("HH")}` : local(hour).format("D.M. [klo] HH");
  const pick = (values: ForecastHour[], value: (h: ForecastHour) => number | undefined, better: (a: number, b: number) => boolean) =>
    values.filter((h) => value(h) !== undefined).reduce<ForecastHour | undefined>(
      (best, h) => (best === undefined || better(value(h)!, value(best)!) ? h : best),
      undefined,
    );
  const peak = pick(hours, (h) => h.consumption, (a, b) => a > b);
  const windiest = pick(hours, (h) => h.wind, (a, b) => a > b);
  const calmest = pick(hours, (h) => h.wind, (a, b) => a < b);
  const windNow = now?.sources.find((source) => source.key === "wind")?.value;

  return (
    <div className={`${fingridCard} flex flex-col gap-3 text-sm`}>
      <div className="text-gray-300">Huomioita</div>
      {peak && <Note>Kulutushuippu {at(peak)} – noin {formatMW(peak.consumption!)}.</Note>}
      {windiest && <Note>Eniten tuulta {at(windiest)} – {formatMW(windiest.wind!)}.</Note>}
      {calmest && <Note>Vähiten tuulta {at(calmest)} – {formatMW(calmest.wind!)}.</Note>}
      {now && windNow !== undefined && <Note>Tuulivoima kattaa nyt {formatPercent(windNow / now.consumption)} kulutuksesta.</Note>}
      {!peak && !windiest && <span className="text-gray-400">Ei ennusteita.</span>}
    </div>
  );
}
