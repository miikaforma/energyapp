"use client";

import usePriceLevel from "@energyapp/app/_hooks/usePriceLevel";
import { Bar } from "react-chartjs-2";
import { BarElement, CategoryScale, Chart as ChartJS, LinearScale, Tooltip, type ChartOptions } from "chart.js";
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import "dayjs/locale/fi";
import { TimePeriod } from "@energyapp/shared/enums";
import { formatPrice } from "@energyapp/utils/spotPriceDay";
import { spotCard } from "./day-view";

ChartJS.register(BarElement, CategoryScale, LinearScale, Tooltip);
dayjs.extend(utc);
dayjs.extend(timezone);

/** One day, month or year: average spot price with and without VAT, c/kWh. */
export type PeriodPrice = { time: Dayjs; withTax: number; noTax: number };

export type PeriodKind = TimePeriod.P1D | TimePeriod.P1M | TimePeriod.P1Y;

const helsinki = (t: Dayjs) => t.tz("Europe/Helsinki").locale("fi");
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The row label: "ma 1.12.", "Joulukuu" or "2026". */
export const periodLabel = (t: Dayjs, kind: PeriodKind) => {
  const h = helsinki(t);
  if (kind === TimePeriod.P1D) return h.format("dd D.M.");
  if (kind === TimePeriod.P1M) return capitalize(h.format("MMMM"));
  return h.format("YYYY");
};

/** Whether `t` is the day, month or year that is going on now. */
export const isCurrentPeriod = (t: Dayjs, kind: PeriodKind, now: Dayjs) => {
  const unit = kind === TimePeriod.P1D ? "day" : kind === TimePeriod.P1M ? "month" : "year";
  return helsinki(t).isSame(helsinki(now), unit);
};

const unitName = (kind: PeriodKind) => (kind === TimePeriod.P1D ? "päivä" : kind === TimePeriod.P1M ? "kuukausi" : "vuosi");

const Unit = () => <span className="ml-1 text-sm font-normal text-gray-400">c/kWh</span>;

const byWithTax = (a: PeriodPrice, b: PeriodPrice) => a.withTax - b.withTax;

export function PeriodSummary({
  prices,
  kind,
  title,
  now,
}: {
  prices: PeriodPrice[];
  kind: PeriodKind;
  title: string;
  now: Dayjs;
}) {
  const priceLevel = usePriceLevel();
  if (prices.length === 0) return null;
  const avgWithTax = prices.reduce((a, p) => a + p.withTax, 0) / prices.length;
  const avgNoTax = prices.reduce((a, p) => a + p.noTax, 0) / prices.length;
  const sorted = [...prices].sort(byWithTax);
  const low = sorted[0]!;
  const high = sorted[sorted.length - 1]!;
  const current = prices.find((p) => isCurrentPeriod(p.time, kind, now));
  const level = priceLevel(avgWithTax, "spot");
  const row = (label: string, p: PeriodPrice, color: string) => (
    <div className="flex justify-between gap-4">
      <span className="text-gray-400">
        {label} <span className="text-gray-300">{periodLabel(p.time, kind)}</span>
      </span>
      <span className="tabular-nums font-semibold" style={{ color }}>
        {formatPrice(p.withTax)}
      </span>
    </div>
  );
  return (
    <div className={spotCard}>
      <div className="text-xs uppercase tracking-wide text-gray-400">{title} · keskihinta</div>
      <div className="mt-1 flex items-baseline">
        <span className="text-5xl font-light tabular-nums" style={{ color: level.color }}>
          {formatPrice(avgWithTax)}
        </span>
        <Unit />
      </div>
      <div className="text-sm text-gray-400">
        {level.text} · alv 0 % {formatPrice(avgNoTax)} c/kWh
      </div>
      <div className="mt-4 flex flex-col gap-1 text-sm">
        {current && row(`Kuluva ${unitName(kind)}`, current, priceLevel(current.withTax, "spot").color)}
        {row("Halvin", low, "#22c55e")}
        {row("Kallein", high, "#f97316")}
      </div>
    </div>
  );
}

export function PeriodBars({ prices, kind, now }: { prices: PeriodPrice[]; kind: PeriodKind; now: Dayjs }) {
  const priceLevel = usePriceLevel();
  const options: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          title: (items) => periodLabel(prices[items[0]?.dataIndex ?? 0]!.time, kind),
          label: (item) => {
            const p = prices[item.dataIndex]!;
            return [`Spot ${formatPrice(p.withTax)} c/kWh`, `alv 0 % ${formatPrice(p.noTax)} c/kWh`];
          },
        },
      },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          color: "#9ca3af",
          maxRotation: 0,
          autoSkip: false,
          callback: (_v, i) => {
            const p = prices[i];
            if (!p) return "";
            const h = helsinki(p.time);
            if (kind === TimePeriod.P1D) return h.date() === 1 || h.date() % 5 === 0 ? h.format("D.") : "";
            if (kind === TimePeriod.P1M) return h.format("MMM").replace(".", "").slice(0, 3);
            return h.format("YYYY");
          },
        },
      },
      y: { beginAtZero: true, ticks: { color: "#9ca3af", maxTicksLimit: 5 }, grid: { color: "rgba(255,255,255,0.07)" } },
    },
  };
  return (
    <div className={spotCard}>
      <div className="mb-2 flex justify-between text-sm">
        <span className="font-semibold">Keskihinnat</span>
        <span className="text-gray-400">spot sis. alv, c/kWh</span>
      </div>
      <div style={{ height: 220 }}>
        <Bar
          options={options}
          data={{
            labels: prices.map((p) => p.time.valueOf()),
            datasets: [
              {
                data: prices.map((p) => p.withTax),
                backgroundColor: prices.map((p) => {
                  const color = priceLevel(p.withTax, "spot").color;
                  return isCurrentPeriod(p.time, kind, now) ? color : `${color}cc`;
                }),
                borderColor: prices.map((p) => (isCurrentPeriod(p.time, kind, now) ? "#ffffff" : "transparent")),
                borderWidth: 2,
                borderRadius: 3,
                categoryPercentage: 1,
                barPercentage: 0.8,
              },
            ],
          }}
        />
      </div>
    </div>
  );
}

export function PeriodList({ prices, kind, now }: { prices: PeriodPrice[]; kind: PeriodKind; now: Dayjs }) {
  const priceLevel = usePriceLevel();
  if (prices.length === 0) return null;
  const sorted = [...prices].sort(byWithTax);
  const low = sorted[0];
  const high = sorted[sorted.length - 1];
  const max = Math.max(...prices.map((p) => p.withTax));
  const floor = Math.min(0, ...prices.map((p) => p.withTax));
  return (
    <div className={spotCard}>
      <div className="flex flex-col gap-0.5">
        {prices.map((p) => {
          const isNow = isCurrentPeriod(p.time, kind, now);
          const color = priceLevel(p.withTax, "spot").color;
          const width = max > floor ? Math.max(4, ((p.withTax - floor) / (max - floor)) * 100) : 4;
          return (
            <div
              key={p.time.valueOf()}
              className={`flex items-center gap-2 rounded-lg px-2 py-1 text-sm ${isNow ? "bg-white/15" : ""}`}
            >
              <span className="w-20 shrink-0 tabular-nums">{periodLabel(p.time, kind)}</span>
              <div className="h-2.5 flex-1 rounded-full bg-white/5">
                <div className="h-2.5 rounded-full" style={{ width: `${width}%`, backgroundColor: color }} />
              </div>
              <span className="w-14 text-right font-semibold tabular-nums" style={{ color }}>
                {formatPrice(p.withTax)}
              </span>
              <span className="w-12 text-right text-xs tabular-nums text-gray-500">{formatPrice(p.noTax)}</span>
              <span className="w-12 text-xs">
                {isNow ? (
                  <span className="text-white">nyt</span>
                ) : p === low ? (
                  <span className="text-emerald-300">halvin</span>
                ) : p === high ? (
                  <span className="text-orange-300">kallein</span>
                ) : null}
              </span>
            </div>
          );
        })}
      </div>
      <div className="mt-3 text-center text-xs text-gray-500">
        Isompi luku: spot-hinta sis. alv, pienempi: alv 0 % (c/kWh, keskihinta)
      </div>
    </div>
  );
}
