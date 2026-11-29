"use client";

import { api } from "@energyapp/trpc/react";
import { describeDatedSchedule, getOnPriceIntervalCoverage, getScheduleComparisonKey, getScheduleView, groupScheduleMarkers, roundTimerEndForDisplay } from "@energyapp/utils/shellyScheduleView";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  Button,
  CircularProgress,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Tooltip,
  Typography,
} from "@mui/material";
import ExpandMoreIcon from "@mui/icons-material/ExpandMore";
import RefreshIcon from "@mui/icons-material/Refresh";
import PowerIcon from "@mui/icons-material/Power";
import PowerOffIcon from "@mui/icons-material/PowerOff";
import { Tag } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import { useState } from "react";

type PriceSlot = { key: string; time: Dayjs; price: number };

const formatTimerEnd = (timestamp: number) => {
  const time = dayjs(roundTimerEndForDisplay(timestamp)).tz("Europe/Helsinki");
  return time.format(time.second() === 0 ? "D.M. HH:mm" : "D.M. HH:mm:ss");
};

export default function CurrentSchedules({
  deviceIds,
  prices,
  now,
}: {
  deviceIds: string[];
  prices: PriceSlot[];
  now: number;
}) {
  const [expanded, setExpanded] = useState(false);
  const query = api.shelly.getCurrentSchedules.useQuery(
    { deviceIds },
    { enabled: expanded && deviceIds.length > 0, refetchOnWindowFocus: false, refetchInterval: 30_000 },
  );
  const lastPrice = prices.at(-1);
  const horizon = new Date(
    Math.max(now + 48 * 60 * 60 * 1000, lastPrice ? lastPrice.time.valueOf() + 15 * 60 * 1000 : 0),
  );
  const scheduleGroups: Array<{
    key: string;
    devices: NonNullable<typeof query.data>;
  }> = [];
  for (const device of query.data ?? []) {
    const view = device.switchId === null
      ? null
      : getScheduleView(device.jobs, device.switchId, new Date(now), horizon);
    const comparisonKey = !device.error && view && view.unsupportedJobs.length === 0 && device.switchId !== null
      ? getScheduleComparisonKey(device.jobs, device.switchId)
      : null;
    const existingGroup = comparisonKey === null
      ? undefined
      : scheduleGroups.find((group) => group.key === comparisonKey);
    if (existingGroup) {
      existingGroup.devices.push(device);
    } else {
      scheduleGroups.push({ key: comparisonKey ?? `device:${device.deviceId}`, devices: [device] });
    }
  }

  return (
    <Accordion expanded={expanded} onChange={(_event, value) => setExpanded(value)} sx={{ mb: 3 }}>
      <AccordionSummary expandIcon={<ExpandMoreIcon />}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          Nykyiset aikataulut
        </Typography>
      </AccordionSummary>
      <AccordionDetails>
        {deviceIds.length === 0 ? (
          <Typography color="text.secondary">Valitse laitteet nähdäksesi niiden aikataulut.</Typography>
        ) : query.isLoading ? (
          <CircularProgress size={24} aria-label="Ladataan aikatauluja" />
        ) : query.isError ? (
          <Alert severity="error">{query.error.message}</Alert>
        ) : (
          <>
            <Button size="small" startIcon={<RefreshIcon />} onClick={() => void query.refetch()} disabled={query.isFetching}>
              Päivitä
            </Button>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
              Ajat esitetään Helsingin aikavyöhykkeessä. Tarkista, että laitteiden aikavyöhyke on sama.
            </Typography>
            {scheduleGroups.map((group) => {
              const device = group.devices[0]!;
              const view = device.switchId === null
                ? null
                : getScheduleView(device.jobs, device.switchId, new Date(now), horizon);
              const onIntervalsByDevice = group.devices.map((member) => {
                const memberView = member.switchId === null
                  ? null
                  : getScheduleView(member.jobs, member.switchId, new Date(now), horizon);
                return memberView && member.switchOn !== null && memberView.unsupportedJobs.length === 0
                  ? getOnPriceIntervalCoverage(
                    prices.map((slot) => ({ start: slot.time.valueOf(), end: slot.time.valueOf() + 15 * 60 * 1000 })),
                    member.switchOn,
                    now,
                    memberView.events,
                    member.timerEnd === null ? null : roundTimerEndForDisplay(member.timerEnd),
                  )
                  : [];
              });
              return (
                <Box key={group.key} sx={{ py: 2, borderTop: "1px solid", borderColor: "divider" }}>
                  {device.error ? (
                    <Alert severity="error" sx={{ mt: 1 }}>{device.deviceName}: {device.error}</Alert>
                  ) : (
                    <>
                      {group.devices.map((member) => (
                        <Box key={member.deviceId} sx={{ mb: 1 }}>
                          <Typography variant="subtitle2" color="primary.main" sx={{ fontWeight: 700 }}>
                            {member.deviceName}
                          </Typography>
                          <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                            {member.switchOn ? <PowerIcon color="success" fontSize="small" /> : <PowerOffIcon color="error" fontSize="small" />}
                            <Typography variant="body2" color="text.secondary">
                              Rele nyt: {member.switchOn ? "päällä" : "pois päältä"}
                            </Typography>
                          </Box>
                          {member.timerEnd !== null && member.timerEnd > now && (
                            <Typography variant="body2">
                              Nykyinen ajastin päättyy {formatTimerEnd(member.timerEnd)}
                            </Typography>
                          )}
                        </Box>
                      ))}
                      {group.devices.length > 1 && (
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                          Laitteilla on samat aikataulut.
                        </Typography>
                      )}
                      {device.jobs.length === 0 ? (
                        <Typography variant="body2">Ei aikatauluja.</Typography>
                      ) : view?.events.length ? (
                        <Box component="ul" sx={{ display: "grid", gridTemplateColumns: "max-content 24px", alignItems: "center", columnGap: 0.5, width: "fit-content", listStyle: "none", pl: 3, mt: 0, mb: 1 }}>
                          {view.events.map((event, index) => {
                            const label = `${event.switchOn ? "Päälle" : "Pois päältä"}${event.automatic ? " (ajastettu palautus)" : ""}`;
                            return (
                              <Box component="li" key={`${event.jobId}-${event.time}-${index}`} sx={{ display: "contents" }}>
                                <Typography variant="body2" sx={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}>
                                  {dayjs(event.time).tz("Europe/Helsinki").format("D.M. HH:mm")}
                                </Typography>
                                <Tooltip title={label}>
                                  <Box component="span" role="img" aria-label={label} tabIndex={0} sx={{ display: "inline-flex", justifyContent: "center" }}>
                                    {event.switchOn ? <PowerIcon color="success" fontSize="small" /> : <PowerOffIcon color="error" fontSize="small" />}
                                  </Box>
                                </Tooltip>
                              </Box>
                            );
                          })}
                        </Box>
                      ) : (
                        <Typography variant="body2" sx={{ mb: 1 }}>
                          Ei kytkentöjä seuraavan 48 tunnin tai julkaistujen hintojen aikana.
                        </Typography>
                      )}
                      {group.devices.flatMap((member) => member.jobs.filter((job) => !job.enable).map((job) => (
                        <Typography key={`disabled-${member.deviceId}-${job.id}`} variant="caption" color="text.secondary" display="block" title={job.timespec}>
                          {group.devices.length > 1 ? `${member.deviceName}: ` : ""}
                          {describeDatedSchedule(job.timespec)
                            ? `${describeDatedSchedule(job.timespec)} (pois käytöstä)`
                            : `Aikataulu ${job.id} pois käytöstä: ${job.timespec}`}
                        </Typography>
                      )))}
                      {view?.laterJobs.map((job) => (
                        <Typography key={`later-${job.jobId}`} variant="body2" color="text.secondary">
                          {group.devices.length > 1 ? "Seuraava ajo" : `Aikataulun ${job.jobId} seuraava ajo`}: {dayjs(job.time).tz("Europe/Helsinki").format("D.M.YYYY HH:mm")}
                        </Typography>
                      ))}
                      {view?.unsupportedJobs.map((job) => (
                        <Alert key={`unsupported-${job.id}`} severity="warning" sx={{ mt: 1 }}>
                          Aikataulua {job.id} ei voida tulkita: {job.timespec}. {JSON.stringify(job.calls)}
                        </Alert>
                      ))}
                      {device.jobs.length > 0 && view && view.unsupportedJobs.length === 0 && prices.length > 0 && (
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
                          {group.devices.length > 1
                            ? "Vihreä: kaikki releet ovat päällä koko jakson. Keltainen: vain osa releistä tai osa jaksosta."
                            : "Vihreä: rele on päällä koko jakson. Keltainen: vain osan jaksosta."}
                        </Typography>
                      )}
                      {device.jobs.length > 0 && prices.length > 0 && (
                        <TableContainer sx={{ maxHeight: 280, mt: 1 }}>
                          <Table size="small" stickyHeader aria-label={`${group.devices.map((member) => member.deviceName).join(", ")}: hinnat ja ajastukset`}>
                            <TableHead>
                              <TableRow><TableCell>Aika</TableCell><TableCell align="center">Kytkentä</TableCell><TableCell align="right">Hinta</TableCell></TableRow>
                            </TableHead>
                            <TableBody>
                              {prices.map((slot, slotIndex) => {
                                const slotEvents = view?.events.filter((event) =>
                                  event.time >= slot.time.valueOf() && event.time < slot.time.valueOf() + 15 * 60 * 1000,
                                ) ?? [];
                                const timersEnding = group.devices.filter((member) => member.timerEnd !== null && member.timerEnd > now &&
                                  roundTimerEndForDisplay(member.timerEnd) >= slot.time.valueOf() && roundTimerEndForDisplay(member.timerEnd) < slot.time.valueOf() + 15 * 60 * 1000);
                                const coverage = onIntervalsByDevice.map((intervals) => intervals[slotIndex]);
                                const allOn = coverage.every((value) => value === "on");
                                const anyOn = coverage.some((value) => value === "on" || value === "partial");
                                const markers = groupScheduleMarkers([
                                  ...slotEvents.map((event) => ({
                                    switchOn: event.switchOn,
                                    label: `${dayjs(event.time).tz("Europe/Helsinki").format("D.M. HH:mm")} ${event.switchOn ? "päälle" : "pois päältä"}${event.automatic ? " (ajastin)" : ""}`,
                                  })),
                                  ...timersEnding.map((member) => ({
                                    switchOn: !member.switchOn,
                                    label: `${member.deviceName}: ${formatTimerEnd(member.timerEnd!)} ajastin päättyy`,
                                  })),
                                ]);
                                const color = slot.price < 10 ? "green" : slot.price < 15 ? "yellow" : slot.price < 20 ? "orange" : "red";
                                return (
                                  <TableRow key={slot.key} sx={allOn ? { bgcolor: "rgba(46, 125, 50, 0.18)" } : anyOn ? { bgcolor: "rgba(237, 170, 35, 0.18)" } : undefined}>
                                    <TableCell sx={{ whiteSpace: "nowrap", width: "1%" }}>{slot.time.tz("Europe/Helsinki").format("D.M. HH:mm")}</TableCell>
                                    <TableCell align="center">
                                      <Box sx={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 0.5, flexWrap: "wrap" }}>
                                      {markers.map((marker) => (
                                        <Tooltip key={String(marker.switchOn)} title={<Box sx={{ whiteSpace: "pre-line" }}>{marker.labels.join("\n")}</Box>}>
                                          <Box component="span" role="img" aria-label={marker.labels.join("; ")} tabIndex={0} sx={{ display: "inline-flex" }}>
                                            {marker.switchOn ? <PowerIcon color="success" fontSize="small" /> : <PowerOffIcon color="error" fontSize="small" />}
                                          </Box>
                                        </Tooltip>
                                      ))}
                                      </Box>
                                    </TableCell>
                                    <TableCell align="right"><Tag color={color}>{slot.price.toLocaleString("fi-FI", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} c/kWh</Tag></TableCell>
                                  </TableRow>
                                );
                              })}
                            </TableBody>
                          </Table>
                        </TableContainer>
                      )}
                    </>
                  )}
                </Box>
              );
            })}
          </>
        )}
      </AccordionDetails>
    </Accordion>
  );
}