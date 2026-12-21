"use client";

import { Doughnut } from "react-chartjs-2";
import { Chart as ChartJS, ArcElement } from "chart.js";
import { type FingridNow } from "@energyapp/utils/fingridOverview";

ChartJS.register(ArcElement);

export const fingridCard = "rounded-2xl bg-white/5 p-3 text-left ring-1 ring-white/10 sm:p-4";
export const formatMW = (value: number) => `${Math.round(value).toLocaleString("fi-FI")} MW`;
export const formatPercent = (share: number) => `${Math.round(share * 100)} %`;

/** Self-sufficiency ring with consumption, production and import/export. */
export function FingridNowCard({ now }: { now: FingridNow }) {
  const share = now.selfSufficiency;
  return (
    <div className={`${fingridCard} flex items-center gap-4`}>
      <div className="relative h-28 w-28 shrink-0">
        <Doughnut
          options={{ cutout: "78%", plugins: { legend: { display: false }, tooltip: { enabled: false } } }}
          data={{
            datasets: [
              {
                data: [Math.min(share, 1), Math.max(0, 1 - share)],
                backgroundColor: ["#6ee7b7", "rgba(255,255,255,0.1)"],
                borderWidth: 0,
              },
            ],
          }}
        />
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-semibold">{formatPercent(share)}</span>
          <span className="text-[10px] text-gray-400">omavarainen</span>
        </div>
      </div>
      <div className="flex flex-col gap-1 text-sm">
        <div className="text-rose-300">
          Kulutus <b className="tabular-nums">{formatMW(now.consumption)}</b>
        </div>
        <div className="text-emerald-300">
          Tuotanto <b className="tabular-nums">{formatMW(now.production)}</b>
        </div>
        <div className="text-sky-300">
          {now.balance < 0 ? "Tuonti" : "Vienti"} {formatMW(Math.abs(now.balance))}
        </div>
        <div className="text-xs text-gray-400">{now.updatedAt.tz("Europe/Helsinki").format("D.M. HH:mm")}</div>
      </div>
    </div>
  );
}

/** Production by source, largest first. */
export function FingridProductionMix({ now }: { now: FingridNow }) {
  return (
    <div className={fingridCard}>
      {now.sources.map((source) => (
        <div key={source.key} className="flex items-center gap-3 py-1 text-sm">
          <span className="w-24 shrink-0 text-gray-300">{source.name}</span>
          <div className="h-2 flex-1 rounded-full bg-white/10">
            <div className="h-2 rounded-full" style={{ width: `${source.share * 100}%`, background: source.color }} />
          </div>
          <span className="w-20 shrink-0 text-right tabular-nums">{formatMW(source.value)}</span>
        </div>
      ))}
    </div>
  );
}
