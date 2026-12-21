"use client";

import usePriceLevel from "@energyapp/app/_hooks/usePriceLevel";
// The parts of the spot price day view (Tunti / 15 min).
import { useState } from "react";
import dayjs, { type Dayjs } from "dayjs";
import "dayjs/locale/fi";
import { Bar } from "react-chartjs-2";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  BarElement,
  Tooltip,
  type ChartOptions,
  type Plugin,
} from "chart.js";
import {
  average,
  cheapest,
  cheapestWindow,
  formatPrice,
  groupSlots,
  helsinkiDay,
  mostExpensive,
  slotValue,
  type PriceSlot,
  type PriceView,
} from "@energyapp/utils/spotPriceDay";

ChartJS.register(CategoryScale, LinearScale, BarElement, Tooltip);

export const spotCard =
  "rounded-2xl bg-white/5 p-3 text-left ring-1 ring-white/10 sm:p-4";

const priceName = (view: PriceView) =>
  view === "full" ? "sähkön hinta" : "spot-hinta";

function Unit() {
  return <span className="ml-1 text-sm font-normal text-gray-400">c/kWh</span>;
}

/** "tänään", "huomenna" or a weekday with the date. */
export const dayName = (t: Dayjs, now: Dayjs) => {
  const key = helsinkiDay(t);
  if (key === helsinkiDay(now)) return "tänään";
  if (key === helsinkiDay(now.add(1, "day"))) return "huomenna";
  if (key === helsinkiDay(now.subtract(1, "day"))) return "eilen";
  return t.locale("fi").format("dd D.M.");
};

const other = (slot: PriceSlot, view: PriceView) =>
  view === "full"
    ? `spot ${formatPrice(slot.spot)} (alv 0 % ${formatPrice(slot.spotNoVat)}) c/kWh`
    : `alv 0 % ${formatPrice(slot.spotNoVat)} · sähkön hinta ${formatPrice(slot.full)} c/kWh`;

/** All the decimals a fee has (e.g. electricity tax 2,917875), at least two. */
const formatExact = (value: number) =>
  value.toLocaleString("fi-FI", { minimumFractionDigits: 2, maximumFractionDigits: 6 });

/** How the electricity price of a slot is made up. */
function PriceBreakdown({ slot }: { slot: PriceSlot }) {
  return (
    <div className="mb-1 ml-14 mr-2 rounded-lg bg-black/30 px-3 py-2 text-xs">
      {slot.parts.map((p) => (
        <div key={p.label} className="flex justify-between gap-4 text-gray-300">
          <span>{p.label}</span>
          <span className="tabular-nums">{formatExact(p.value)}</span>
        </div>
      ))}
      <div className="mt-1 flex justify-between gap-4 border-t border-white/10 pt-1 font-semibold">
        <span>Sähkön hinta</span>
        <span className="tabular-nums">{formatPrice(slot.full)} c/kWh</span>
      </div>
      <div className="mt-1 text-gray-500">
        {slot.source === "contract"
          ? "Sopimuksen mukaan"
          : "Omilla hinta-asetuksilla"}
      </div>
    </div>
  );
}

/** The price now, the next slot and today's average. */
export function NowCard({
  slots,
  current,
  view,
  now,
}: {
  slots: PriceSlot[];
  current: PriceSlot;
  view: PriceView;
  now: Dayjs;
}) {
  const priceLevel = usePriceLevel();
  const next = slots[slots.indexOf(current) + 1];
  const todayAvg = average(
    slots.filter((s) => helsinkiDay(s.time) === helsinkiDay(now)),
    view,
  );
  const value = slotValue(current, view);
  return (
    <div
      className={`${spotCard} flex flex-wrap items-end justify-between gap-4`}
    >
      <div>
        <div className="text-xs uppercase tracking-wide text-gray-400">
          Nyt {current.time.format("HH:mm")}–{current.end.format("HH:mm")}
        </div>
        <div
          className="text-5xl font-light tabular-nums"
          style={{ color: priceLevel(value, view).color }}
        >
          {formatPrice(value)}
          <Unit />
        </div>
        <div className="text-sm text-gray-400">
          {priceLevel(value, view).text} · {other(current, view)}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        {next && (
          <>
            <span className="text-gray-400">
              Seuraavaksi {next.time.format("HH:mm")}
            </span>
            <b
              className="text-right tabular-nums"
              style={{ color: priceLevel(slotValue(next, view), view).color }}
            >
              {formatPrice(slotValue(next, view))}
            </b>
          </>
        )}
        {todayAvg !== undefined && (
          <>
            <span className="text-gray-400">Tänään keskimäärin</span>
            <b className="text-right tabular-nums">{formatPrice(todayAvg)}</b>
            <span className="text-gray-400">Nyt vs. keskiarvo</span>
            <b className="text-right tabular-nums">
              {value >= todayAvg ? "+" : ""}
              {todayAvg === 0
                ? "–"
                : `${Math.round(((value - todayAvg) / Math.abs(todayAvg)) * 100)} %`}
            </b>
          </>
        )}
      </div>
    </div>
  );
}

/** A day other than today: its average, cheapest and most expensive slot. */
export function DayCard({
  slots,
  date,
  view,
}: {
  slots: PriceSlot[];
  date: Dayjs;
  view: PriceView;
}) {
  const priceLevel = usePriceLevel();
  const avg = average(slots, view);
  const low = cheapest(slots, view);
  const high = mostExpensive(slots, view);
  if (avg === undefined || !low || !high) return null;
  return (
    <div
      className={`${spotCard} flex flex-wrap items-end justify-between gap-4`}
    >
      <div>
        <div className="text-xs uppercase tracking-wide text-gray-400">
          {date.locale("fi").format("dddd D.M.YYYY")} keskimäärin
        </div>
        <div
          className="text-5xl font-light tabular-nums"
          style={{ color: priceLevel(avg, view).color }}
        >
          {formatPrice(avg)}
          <Unit />
        </div>
        <div className="text-sm text-gray-400">{priceName(view)}</div>
      </div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm">
        <span className="text-gray-400">Halvin {low.time.format("HH:mm")}</span>
        <b
          className="text-right tabular-nums"
          style={{ color: priceLevel(slotValue(low, view), view).color }}
        >
          {formatPrice(slotValue(low, view))}
        </b>
        <span className="text-gray-400">
          Kallein {high.time.format("HH:mm")}
        </span>
        <b
          className="text-right tabular-nums"
          style={{ color: priceLevel(slotValue(high, view), view).color }}
        >
          {formatPrice(slotValue(high, view))}
        </b>
      </div>
    </div>
  );
}

const nowLine: Plugin<"bar"> = {
  id: "nowLine",
  afterDatasetsDraw(chart, _args, options) {
    const index = (options as { index?: number }).index;
    if (index === undefined || index < 0) return;
    const bar = chart.getDatasetMeta(0).data[index] as unknown as
      { x: number } | undefined;
    if (!bar) return;
    const { ctx, chartArea } = chart;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.8)";
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    ctx.moveTo(bar.x, chartArea.top);
    ctx.lineTo(bar.x, chartArea.bottom);
    ctx.stroke();
    ctx.restore();
  },
};

/** Coloured bars over the shown days; with `current`, a "now" line and dimmed past slots. */
export function PriceBars({
  slots,
  current,
  view,
  now,
}: {
  slots: PriceSlot[];
  current?: PriceSlot;
  view: PriceView;
  now: Dayjs;
}) {
  const priceLevel = usePriceLevel();
  const currentIndex = current ? slots.indexOf(current) : -1;
  const options: ChartOptions<"bar"> = {
    responsive: true,
    maintainAspectRatio: false,
    animation: false,
    plugins: {
      legend: { display: false },
      tooltip: {
        callbacks: {
          title: (items) => {
            const s = slots[items[0]?.dataIndex ?? 0]!;
            return `${dayName(s.time, now)} ${s.time.format("HH:mm")}–${s.end.format("HH:mm")}`;
          },
          label: (item) => {
            const s = slots[item.dataIndex]!;
            return [
              `Sähkön hinta ${formatPrice(s.full)} c/kWh`,
              `Spot ${formatPrice(s.spot)} c/kWh`,
            ];
          },
        },
      },
      // @ts-expect-error options of the custom plugin above
      nowLine: { index: currentIndex },
    },
    scales: {
      x: {
        grid: { display: false },
        ticks: {
          color: "#9ca3af",
          maxRotation: 0,
          autoSkip: false,
          callback: (_v, i) => {
            const t = slots[i]?.time.tz("Europe/Helsinki");
            if (!t || t.minute() !== 0) return "";
            if (t.hour() === 0) return t.format("D.M.");
            return t.hour() % 6 === 0 ? t.format("HH") : "";
          },
        },
      },
      y: {
        ticks: { color: "#9ca3af", maxTicksLimit: 5 },
        grid: { color: "rgba(255,255,255,0.07)" },
      },
    },
  };
  return (
    <div style={{ height: 240 }}>
      <Bar
        options={options}
        plugins={[nowLine]}
        data={{
          labels: slots.map((s) => s.time.valueOf()),
          datasets: [
            {
              data: slots.map((s) => slotValue(s, view)),
              backgroundColor: slots.map((s) => {
                const color = priceLevel(slotValue(s, view), view).color;
                return current && s.end.isBefore(now) ? `${color}55` : color;
              }),
              borderRadius: 2,
              categoryPercentage: 1,
              barPercentage: 0.85,
            },
          ],
        }}
      />
    </div>
  );
}

/** The cheapest 1–4 hour runs that haven't ended. */
export function CheapestTimes({
  slots,
  minutes,
  view,
  now,
}: {
  slots: PriceSlot[];
  minutes: number;
  view: PriceView;
  now: Dayjs;
}) {
  const priceLevel = usePriceLevel();
  const windows = [1, 2, 3, 4].flatMap((h) => {
    const w = cheapestWindow(slots, h, minutes, view, now);
    return w ? [{ h, w }] : [];
  });
  if (windows.length === 0) return null;
  return (
    <div className={spotCard}>
      <div className="mb-2 text-sm text-gray-300">Halvimmat ajat</div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {windows.map(({ h, w }) => (
          <div key={h} className="rounded-xl bg-white/5 px-3 py-2">
            <div className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-gray-400">{h} h</span>
              <span className="tabular-nums" style={{ color: priceLevel(w.avg, view).color }}>
                ka. {formatPrice(w.avg)}
              </span>
            </div>
            <div className="whitespace-nowrap text-sm font-semibold">
              {dayName(w.start, now)} {w.start.format("HH:mm")}–{w.end.format("HH:mm")}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Every slot as a row with a price bar, grouped by day (today: earlier / now and later). */
export function SlotList({
  slots,
  current,
  view,
  now,
  extraFrom,
}: {
  slots: PriceSlot[];
  current?: PriceSlot;
  view: PriceView;
  now: Dayjs;
  extraFrom?: Dayjs;
}) {
  const priceLevel = usePriceLevel();
  const [showPast, setShowPast] = useState(false);
  const [open, setOpen] = useState<number | undefined>();
  const values = slots.map((s) => slotValue(s, view));
  const max = Math.max(...values, 1);
  const min = Math.min(...values, max);
  // Bars start a bit below the cheapest price, so the differences show.
  const floor = Math.max(0, min - (max - min) * 0.5);
  const otherName = view === "full" ? "spot" : "sähkön hinta";
  return (
    <>
      {groupSlots(slots, now, extraFrom).map((g) => {
        if (g.past && !showPast) {
          return (
            <button
              key={g.key}
              onClick={() => setShowPast(true)}
              className="text-sm text-sky-300"
            >
              Näytä aiemmat tänään ({g.slots.length})
            </button>
          );
        }
        const low = cheapest(g.slots, view);
        return (
          <div key={g.key} className={spotCard}>
            <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-semibold first-letter:uppercase">
                {g.title}
              </span>
              <span className="text-xs text-gray-400">
                ka. {formatPrice(average(g.slots, view) ?? 0)}
                {low &&
                  ` · halvin ${low.time.format("HH:mm")} (${formatPrice(slotValue(low, view))})`}
              </span>
            </div>
            {g.slots.map((s) => {
              const value = slotValue(s, view);
              const isNow = s === current;
              const key = s.time.valueOf();
              return (
                <div key={key}>
                  <button
                    type="button"
                    onClick={() => setOpen(open === key ? undefined : key)}
                    aria-expanded={open === key}
                    className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm hover:bg-white/5 ${isNow ? "bg-white/15" : ""} ${g.past ? "opacity-50" : ""}`}
                  >
                    <span className="w-12 tabular-nums text-gray-300">
                      {s.time.format("HH:mm")}
                    </span>
                    <div className="relative h-2.5 flex-1 rounded-full bg-white/5">
                      <div
                        className="absolute left-0 top-0 h-2.5 rounded-full"
                        style={{
                          width: `${Math.max(3, ((value - floor) / (max - floor || 1)) * 100)}%`,
                          background: priceLevel(value, view).color,
                        }}
                      />
                    </div>
                    <span
                      className="w-14 text-right font-semibold tabular-nums"
                      style={{ color: priceLevel(value, view).color }}
                    >
                      {formatPrice(value)}
                    </span>
                    <span className="w-12 text-right text-xs tabular-nums text-gray-500">
                      {formatPrice(view === "full" ? s.spot : s.full)}
                    </span>
                    <span className="w-10 text-xs">
                      {isNow ? (
                        <span className="text-white">nyt</span>
                      ) : s === low ? (
                        <span className="text-emerald-300">halvin</span>
                      ) : null}
                    </span>
                  </button>
                  {open === key && <PriceBreakdown slot={s} />}
                </div>
              );
            })}
          </div>
        );
      })}
      <div className="text-center text-xs text-gray-500">
        Isompi luku: {priceName(view)}, pienempi: {otherName} (c/kWh). Napauta
        riviä nähdäksesi hinnan osat.
      </div>
    </>
  );
}
