"use client";

import {
  Box,
} from "@mui/material";
import { type api } from "@energyapp/trpc/server";
import RuuviTagDevice from "./device-ruuvitag";
import RuuviAirDevice from "./device-ruuviair";
import { api as client } from "@energyapp/trpc/react";
import { type RouterOutputs } from "@energyapp/trpc/shared";
import { describeAlert } from "./alert-rules";

type Device = Awaited<
  ReturnType<typeof api.ruuvi.getDevicesWithInfo.query>
>[number];

/** The card with the user's active alert for the sensor in its corner (#65). */
function WithAlert({ accessId, alerts, children }: { accessId: string; alerts: Alert[]; children: React.ReactNode }) {
  const mine = alerts.filter((alert) => alert.accessId === accessId && !alert.muted);
  return (
    <div className="relative">
      {children}
      {mine.length > 0 && (
        <span className="pointer-events-none absolute right-3 top-3 z-10 max-w-[70%] truncate rounded-full bg-red-600 px-2 py-0.5 text-xs font-medium text-white shadow">
          {describeAlert(mine[0]!)}{mine.length > 1 ? ` +${mine.length - 1}` : ""}
        </span>
      )}
    </div>
  );
}

type Alert = RouterOutputs["ruuviAlert"]["active"][number];

export default function RuuviDeviceList({ devices }: { devices: Device[] }) {
  const { data: alerts = [] } = client.ruuviAlert.active.useQuery(undefined, { refetchInterval: 60_000 });
  const ruuviTagDevices = devices.filter((device) => device.latestData?.data_format === '5');
  const ruuviAirDevices = devices.filter((device) => device.latestData?.data_format === 'E1');

  return (
    <Box
      sx={{
        width: "100%",
        display: "flex",
        flexDirection: "column",
        gap: 2,
      }}
    >
      <Box
        sx={{
          width: "100%",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(min(320px, 100%), 1fr))",
          gap: 2,
        }}
      >
        {ruuviTagDevices.map((device) =>
          <WithAlert key={device.accessId} accessId={device.accessId} alerts={alerts}>
            <RuuviTagDevice device={device} />
          </WithAlert>
        )}
      </Box>
      <Box
        sx={{
          width: "100%",
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(min(320px, 100%), 1fr))",
          gap: 2,
        }}
      >
        {ruuviAirDevices.map((device) =>
          <WithAlert key={device.accessId} accessId={device.accessId} alerts={alerts}>
            <RuuviAirDevice device={device} />
          </WithAlert>
        )}
      </Box>
    </Box>
  );

  // return (
  //   <Box
  //     sx={{
  //       width: "100%",
  //       display: "grid",
  //       gridTemplateColumns: "repeat(auto-fill, minmax(min(320px, 100%), 1fr))",
  //       gap: 2,
  //     }}
  //   >
  //     {devices.map((device) => {
  //       if (device.latestData?.data_format == '5') {
  //         return <RuuviTagDevice key={device.accessId} device={device} />;
  //       }
  //       if (device.latestData?.data_format == 'E1') {
  //         return <RuuviAirDevice key={device.accessId} device={device} />;
  //       }
  //       return null;
  //     })}
  //   </Box>
  // );
}
