"use client";

import { Select } from "antd";
import { api } from "@energyapp/trpc/react";
import { useMeteringPointStore } from "@energyapp/app/_stores/meteringPoint/meteringPoint";
import { formatEan } from "@energyapp/app/_components/Contracts/metering-point-display";

/**
 * Chooses which consumption (AG01) or production (AG02) metering point of the
 * selected household the page shows (#53). Hidden when there is only one.
 */
export default function MeteringPointPicker({ type, width = "calc(100vw - 32px)" }: { type: "AG01" | "AG02"; width?: string }) {
  const { data: points } = api.datahub.getMeteringPoints.useQuery({ type });
  const selected = useMeteringPointStore((state) => state.selected[type]);
  const select = useMeteringPointStore((state) => state.select);

  if (!points || points.length < 2) return null;

  // The server falls back to the first point for a stale choice; show the same.
  const value = points.some((point) => point.ean === selected) ? selected : points[0]!.ean;

  return (
    <div style={{ width, paddingBottom: 8 }}>
      <Select
        aria-label="Mittapaikka"
        style={{ width: "100%" }}
        value={value}
        onChange={(ean: string) => select(type, ean)}
        options={points.map((point) => ({
          value: point.ean,
          label: point.name && point.name !== point.ean ? `${point.name} (${formatEan(point.ean)})` : formatEan(point.ean),
        }))}
      />
    </div>
  );
}
