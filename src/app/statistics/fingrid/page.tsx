"use client";

import dayjs from "dayjs";
import useGetLatest from "@energyapp/app/_hooks/queries/fingrid/useGetLatest";
import useGetDataset from "@energyapp/app/_hooks/queries/fingrid/useGetDataset";
import { FingridNowCard, FingridProductionMix } from "@energyapp/app/_components/Descriptions/fingrid-now";
import { FingridForecastChart, FingridForecastNotes } from "@energyapp/app/_components/Charts/fingrid-forecast";
import {
  FORECAST_DATASETS,
  LATEST_DATASETS,
  fingridNow,
  forecastHours,
} from "@energyapp/utils/fingridOverview";

export default function FingridStatistics() {
  const { data: latest } = useGetLatest({ datasetIds: LATEST_DATASETS });
  const { data: series } = useGetDataset({ datasetIds: FORECAST_DATASETS, startTime: dayjs().startOf("hour") });

  if (!latest || !series) return <p>Ladataan...</p>;

  const now = fingridNow(latest);
  const hours = forecastHours(series, dayjs());

  return (
    <div className="flex flex-col gap-3 pb-8" style={{ width: "calc(100vw - 32px)", maxWidth: 1024 }}>
      {now ? (
        <div className="grid gap-3 md:grid-cols-2">
          <FingridNowCard now={now} />
          <FingridProductionMix now={now} />
        </div>
      ) : (
        <p className="text-gray-400">Fingridin reaaliaikaisia tietoja ei ole saatavilla.</p>
      )}
      <div className="grid gap-3 md:grid-cols-3">
        <div className="md:col-span-2">
          <FingridForecastChart hours={hours} />
        </div>
        <FingridForecastNotes hours={hours} now={now} />
      </div>
      <a className="text-sm text-gray-400 underline" href="https://www.fingrid.fi/online" rel="noopener noreferrer">
        Sähköjärjestelmän tila (Fingrid)
      </a>
    </div>
  );
}
