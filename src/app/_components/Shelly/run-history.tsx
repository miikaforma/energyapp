"use client";

import { Alert, Table, Tag } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { api } from "@energyapp/trpc/react";
import { formatDuration } from "@energyapp/utils/scheduleDisplay";
import { type ShellyRunRow } from "@energyapp/server/api/routers/shellyRun";

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = "Europe/Helsinki";
const fi = (value: number, digits: number) =>
  value.toLocaleString("fi-FI", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const energy = (wattHours: number | null) =>
  wattHours === null ? "–" : wattHours >= 1000 ? `${fi(wattHours / 1000, 2)} kWh` : `${fi(wattHours, 0)} Wh`;
const power = (watts: number | null) =>
  watts === null ? "–" : watts >= 1000 ? `${fi(watts / 1000, 1)} kW` : `${fi(watts, 0)} W`;

/** "21.12. 13:05", or only the time when it's the same day as `sameDayAs`. */
const time = (value: Date, sameDayAs?: Date) => {
  const local = dayjs(value).tz(TZ);
  return sameDayAs && local.isSame(dayjs(sameDayAs).tz(TZ), "day") ? local.format("HH:mm") : local.format("D.M. HH:mm");
};

type RunsQuery = {
  target: "DEVICE" | "GROUP";
  id?: string;
  from: Dayjs;
  to: Dayjs;
};

/** Runs of consumption (#55) in the range, with totals; refreshed every minute while the range includes now. */
export const useShellyRuns = ({ target, id, from, to }: RunsQuery) => {
  const includesNow = dayjs().isBefore(to) && dayjs().isAfter(from);
  const query = api.shellyRun.getRuns.useQuery(
    { target, id: id ?? "", from: from.toDate(), to: to.toDate() },
    { enabled: !!id, refetchInterval: includesNow ? 60_000 : false },
  );
  const runs = query.data?.runs ?? [];
  const now = Date.now();
  return {
    ...query,
    runs,
    totalMs: runs.reduce((sum, run) => sum + (run.durationMs ?? now - run.startedAt.getTime()), 0),
    totalWh: runs.reduce((sum, run) => sum + (run.energyWh ?? 0), 0),
  };
};

export const formatEnergy = energy;

/** When the device or group started and stopped consuming. */
export default function ShellyRunTable({ query }: { query: ReturnType<typeof useShellyRuns> }) {
  const { runs, isLoading, data } = query;
  const now = Date.now();

  return (
    <>
      {data?.truncated && (
        <Alert type="info" showIcon style={{ marginBottom: 8 }} message="Näytetään vain uusimmat jaksot. Valitse lyhyempi aikaväli nähdäksesi kaikki." />
      )}
      <Table<ShellyRunRow>
        rowKey="id"
        size="small"
        loading={isLoading}
        dataSource={runs}
        pagination={runs.length > 50 ? { pageSize: 50, showSizeChanger: false } : false}
        locale={{ emptyText: "Ei kulutusjaksoja valitulla aikavälillä" }}
        columns={[
          { title: "Alkoi", key: "startedAt", render: (_, run) => time(run.startedAt) },
          {
            title: "Loppui",
            key: "endedAt",
            render: (_, run) => (run.endedAt ? time(run.endedAt, run.startedAt) : <Tag color="green">käynnissä</Tag>),
          },
          { title: "Kesto", key: "duration", render: (_, run) => formatDuration(run.durationMs ?? now - run.startedAt.getTime()) },
          { title: "Energia", key: "energy", align: "right", render: (_, run) => energy(run.energyWh) },
          { title: "Huippu", key: "peak", align: "right", responsive: ["sm"], render: (_, run) => power(run.peakPowerW) },
        ]}
      />
    </>
  );
}
