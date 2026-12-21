"use client";

// The three views of the Ruuvi device page: Mittaritaulu (metric tiles and one
// chart), Kuvaajat (a small chart per metric) and Päivittäin (one row per day).
import { useMemo, useState } from "react";
import dayjs from "dayjs";
import "dayjs/locale/fi";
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
} from "chart.js";
import {
  byHelsinkiDay,
  formatMetric,
  pointStats,
  type Metric,
  type MetricKey,
  type Point,
  type RuuviLatest,
  type RuuviSeries,
} from "@energyapp/utils/ruuviSeries";

ChartJS.register(CategoryScale, LinearScale, PointElement, LineElement, Filler, Tooltip, Legend);

export const ruuviCard = "rounded-2xl bg-white/5 p-3 text-left ring-1 ring-white/10 sm:p-4";

type ViewProps = { series: RuuviSeries; latest: RuuviLatest; metrics: Metric[] };

const helsinki = (p: Point) => p.time.tz("Europe/Helsinki");

/**
 * Axis labels: the date at midnight, hours in between (fewer on longer ranges).
 * On a narrow chart only every n-th date is labelled so they don't overlap.
 */
const axisLabel = (points: Point[]) => {
  const span = points.length > 1 ? points[points.length - 1]!.time.diff(points[0]!.time, "hour") : 0;
  const every = span <= 30 ? 3 : span <= 80 ? 12 : 24;
  const first = points[0] ? helsinki(points[0]).startOf("day") : undefined;
  return (index: number, chartWidth: number) => {
    const p = points[index];
    if (!p || !first) return "";
    const t = helsinki(p);
    if (t.minute() !== 0) return "";
    if (t.hour() === 0) {
      // About 44 px per "D.M." label.
      const days = Math.max(1, Math.ceil(span / 24));
      const dayStep = Math.max(1, Math.ceil(days / Math.max(1, Math.floor(chartWidth / 44))));
      return Math.round(t.diff(first, "day", true)) % dayStep === 0 ? t.format("D.M.") : "";
    }
    return every < 24 && t.hour() % every === 0 && chartWidth / (span / every) >= 28 ? t.format("HH") : "";
  };
};

export function MetricChart({ metric, points, height, band = true }: { metric: Metric; points: Point[]; height: number; band?: boolean }) {
  const label = axisLabel(points);
  const options: ChartOptions<"line"> = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    interaction: { mode: "index", intersect: false },
    plugins: {
      legend: { display: false },
      tooltip: {
        filter: (item) => item.datasetIndex === 2,
        callbacks: {
          title: (items) => (items[0] ? helsinki(points[items[0].dataIndex]!).format("D.M. HH:mm") : ""),
          label: (item) => {
            const p = points[item.dataIndex]!;
            return band && p.min !== p.max
              ? `${formatMetric(metric, p.avg)} (${formatMetric(metric, p.min)} – ${formatMetric(metric, p.max)})`
              : formatMetric(metric, p.avg);
          },
        },
      },
    },
    scales: {
      x: { ticks: { color: "#9ca3af", maxRotation: 0, autoSkip: false, callback(_v, i) { return label(i, this.chart.width); } }, grid: { display: false } },
      y: { ticks: { color: "#9ca3af", maxTicksLimit: 5 }, grid: { color: "rgba(255,255,255,0.07)" } },
    },
    elements: { point: { radius: 0 }, line: { tension: 0.25 } },
  };
  return (
    <div style={{ height }}>
      <Line
        options={options}
        data={{
          labels: points.map((p) => p.time.valueOf()),
          datasets: [
            { label: "max", data: points.map((p) => (band ? p.max : null)), borderWidth: 0, backgroundColor: `${metric.color}33`, fill: "+1" },
            { label: "min", data: points.map((p) => (band ? p.min : null)), borderWidth: 0 },
            { label: metric.name, data: points.map((p) => p.avg), borderColor: metric.color, borderWidth: 2 },
          ],
        }}
      />
    </div>
  );
}

const withoutBattery = (metrics: Metric[]) => metrics.filter((m) => m.key !== "battery");

/** Mittaritaulu: a tile per metric; the chosen one is charted with its min–max band. */
export function DashboardView({ series, latest, metrics }: ViewProps) {
  const [selected, setSelected] = useState<MetricKey>("temperature");
  const metric = metrics.find((m) => m.key === selected) ?? metrics[0];
  const stats = metric ? pointStats(series[metric.key]) : undefined;
  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {withoutBattery(metrics).map((m) => {
          const active = m.key === metric?.key;
          const s = pointStats(series[m.key]);
          return (
            <button
              key={m.key}
              onClick={() => setSelected(m.key)}
              className={`${ruuviCard} transition ${active ? "" : "hover:bg-white/10"}`}
              style={active ? { boxShadow: `inset 0 0 0 2px ${m.color}` } : undefined}
            >
              <div className="text-xs uppercase tracking-wide text-gray-400">{m.name}</div>
              <div className="mt-1 text-2xl font-semibold tabular-nums" style={{ color: m.color }}>
                {formatMetric(m, latest[m.key])}
              </div>
              {s && (
                <div className="mt-1 text-xs tabular-nums text-gray-400">
                  ↓ {formatMetric(m, s.min)} · ↑ {formatMetric(m, s.max)}
                </div>
              )}
            </button>
          );
        })}
      </div>
      {metric && (
        <div className={ruuviCard}>
          <div className="mb-2 text-sm text-gray-300">{metric.name}</div>
          <MetricChart metric={metric} points={series[metric.key]} height={300} />
          {stats && (
            <div className="mt-3 grid grid-cols-3 gap-2 text-center text-sm">
              <div>
                <div className="text-xs text-gray-400">Alin</div>
                <div className="tabular-nums">{formatMetric(metric, stats.min)}</div>
                <div className="text-xs text-gray-500">{stats.minAt?.tz("Europe/Helsinki").format("D.M. HH:mm")}</div>
              </div>
              <div>
                <div className="text-xs text-gray-400">Keskiarvo</div>
                <div className="tabular-nums">{formatMetric(metric, stats.avg)}</div>
              </div>
              <div>
                <div className="text-xs text-gray-400">Ylin</div>
                <div className="tabular-nums">{formatMetric(metric, stats.max)}</div>
                <div className="text-xs text-gray-500">{stats.maxAt?.tz("Europe/Helsinki").format("D.M. HH:mm")}</div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/** Kuvaajat: every metric its own small chart. */
export function ChartsView({ series, latest, metrics }: ViewProps) {
  return (
    <div className="flex flex-col gap-3">
      {metrics.map((m) => {
        const s = pointStats(series[m.key]);
        return (
          <div key={m.key} className={`${ruuviCard} py-3`}>
            <div className="flex items-baseline justify-between">
              <span className="text-sm text-gray-300">{m.name}</span>
              <span className="text-xl font-semibold tabular-nums" style={{ color: m.color }}>
                {formatMetric(m, latest[m.key])}
              </span>
            </div>
            {s && (
              <div className="text-right text-xs tabular-nums text-gray-500">
                {formatMetric(m, s.min)} – {formatMetric(m, s.max)}
              </div>
            )}
            <MetricChart metric={m} points={series[m.key]} height={m.key === "battery" ? 70 : 110} band={m.key !== "battery"} />
          </div>
        );
      })}
    </div>
  );
}

/**
 * Päivittäin: the chosen metric now, today's chart, and one min–max row per day.
 * With `asOf` (looking at the past) that day stands in for today.
 */
export function DailyView({ series, latest, metrics, asOf }: ViewProps & { asOf?: dayjs.Dayjs }) {
  const [selected, setSelected] = useState<MetricKey>("temperature");
  const shown = withoutBattery(metrics);
  const metric = shown.find((m) => m.key === selected) ?? shown[0];
  const days = useMemo(() => (metric ? byHelsinkiDay(series[metric.key]) : []), [series, metric]);
  if (!metric) return null;
  const lo = Math.min(...days.map((d) => d.stats.min));
  const hi = Math.max(...days.map((d) => d.stats.max));
  const pos = (v: number) => `${((v - lo) / (hi - lo || 1)) * 100}%`;
  const today = (asOf ?? dayjs()).tz("Europe/Helsinki").format("YYYY-MM-DD");
  const todayName = asOf ? asOf.tz("Europe/Helsinki").locale("fi").format("dd D.M.") : "Tänään";
  const todayPoints = days.find((d) => d.day === today)?.points;
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <div className={`${ruuviCard} flex items-end justify-between gap-3`}>
        <div>
          <div className="text-xs uppercase tracking-wide text-gray-400">{metric.name} {asOf ? `${todayName} lopussa` : "nyt"}</div>
          <div className="text-5xl font-light tabular-nums" style={{ color: metric.color }}>
            {formatMetric(metric, latest[metric.key])}
          </div>
        </div>
        <div className="text-right text-sm text-gray-300">
          {shown
            .filter((m) => m.key !== metric.key)
            .map((m) => (
              <div key={m.key}>
                {m.name} <b className="tabular-nums">{formatMetric(m, latest[m.key])}</b>
              </div>
            ))}
        </div>
      </div>
      <div className="flex flex-wrap gap-1 text-sm">
        {shown.map((m) => (
          <button
            key={m.key}
            onClick={() => setSelected(m.key)}
            className={`rounded-full px-3 py-1 ${m.key === metric.key ? "bg-white text-black" : "bg-white/5 text-gray-300"}`}
          >
            {m.name}
          </button>
        ))}
      </div>
      {todayPoints && (
        <div className={ruuviCard}>
          <div className="mb-1 text-sm text-gray-300">{todayName}</div>
          <MetricChart metric={metric} points={todayPoints} height={120} band={false} />
        </div>
      )}
      {days.length > 0 && (
        <div className={ruuviCard}>
          <div className="mb-2 flex text-xs text-gray-400">
            <span className="w-20">Päivä</span>
            <span className="w-16 text-right">Alin</span>
            <span className="flex-1" />
            <span className="w-16">Ylin</span>
          </div>
          {days.map(({ day, stats }) => (
            <div key={day} className="flex items-center py-1.5 text-sm">
              <span className="w-20 text-gray-300">
                {day === today && !asOf ? "Tänään" : dayjs(day).locale("fi").format("dd D.M.")}
              </span>
              <span className="w-16 pr-2 text-right tabular-nums text-sky-300">{formatMetric(metric, stats.min)}</span>
              <div className="relative mx-1 h-2 flex-1 rounded-full bg-white/10">
                <div
                  className="absolute top-0 h-2 rounded-full"
                  style={{
                    left: pos(stats.min),
                    width: `calc(${pos(stats.max)} - ${pos(stats.min)})`,
                    background: `linear-gradient(90deg, #7dd3fc, ${metric.color})`,
                  }}
                />
                <div
                  className="absolute -top-0.5 h-3 w-0.5 rounded bg-white"
                  style={{ left: pos(stats.avg) }}
                  title={`Keskiarvo ${formatMetric(metric, stats.avg)}`}
                />
              </div>
              <span className="w-16 pl-2 tabular-nums text-orange-300">{formatMetric(metric, stats.max)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
