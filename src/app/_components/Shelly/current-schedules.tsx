"use client";

import { api } from "@energyapp/trpc/react";
import { describeDatedSchedule, getOnPriceIntervalCoverage, getScheduleComparisonKey, getScheduleView, groupScheduleMarkers, roundTimerEndForDisplay } from "@energyapp/utils/shellyScheduleView";
import {
  averagePrice,
  formatDayLabel,
  formatDuration,
  formatPrice,
  formatTimeRange,
  getHelsinkiDay,
  getTotalPriceColor,
  groupSlotRuns,
  SLOT_DURATION_MS,
} from "@energyapp/utils/scheduleDisplay";
import {
  Accordion,
  AccordionDetails,
  AccordionSummary,
  Alert,
  Box,
  ButtonBase,
  Chip,
  CircularProgress,
  IconButton,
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
type Coverage = "on" | "partial" | "off";

const COVERAGE_STYLES: Record<Coverage, { label: string; color: string }> = {
  on: { label: "Päällä", color: "success.main" },
  partial: { label: "Osittain päällä", color: "warning.main" },
  off: { label: "Pois", color: "action.disabled" },
};

const formatTimerEnd = (timestamp: number) => {
  const time = dayjs(roundTimerEndForDisplay(timestamp)).tz("Europe/Helsinki");
  return time.format(time.second() === 0 ? "D.M. HH:mm" : "D.M. HH:mm:ss");
};

const SwitchIcon = ({ switchOn }: { switchOn: boolean }) =>
  switchOn ? <PowerIcon color="success" fontSize="small" /> : <PowerOffIcon color="error" fontSize="small" />;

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
  const [openRuns, setOpenRuns] = useState<Set<string>>(new Set());
  const query = api.shelly.getCurrentSchedules.useQuery(
    { deviceIds },
    { enabled: expanded && deviceIds.length > 0, refetchOnWindowFocus: false, refetchInterval: 30_000 },
  );
  const today = getHelsinkiDay(now);
  const lastPrice = prices.at(-1);
  const priceHorizonEnd = lastPrice ? lastPrice.time.valueOf() + SLOT_DURATION_MS : now;
  const horizon = new Date(Math.max(now + 48 * 60 * 60 * 1000, priceHorizonEnd));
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

  const toggleRun = (runKey: string) => {
    setOpenRuns((current) => {
      const next = new Set(current);
      if (next.has(runKey)) next.delete(runKey);
      else next.add(runKey);
      return next;
    });
  };

  return (
    <Accordion
      expanded={expanded}
      onChange={(_event, value) => setExpanded(value)}
      variant="outlined"
      disableGutters
      sx={{ mb: 2, borderRadius: 2, overflow: "hidden", "&::before": { display: "none" } }}
    >
      <AccordionSummary expandIcon={<ExpandMoreIcon />} sx={{ px: { xs: 1.5, sm: 2 } }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
          Nykyiset aikataulut
        </Typography>
      </AccordionSummary>
      <AccordionDetails sx={{ px: { xs: 1.5, sm: 2 }, pt: 0 }}>
        {deviceIds.length === 0 ? (
          <Typography color="text.secondary">Valitse laitteet nähdäksesi niiden aikataulut.</Typography>
        ) : query.isLoading ? (
          <CircularProgress size={24} aria-label="Ladataan aikatauluja" />
        ) : query.isError ? (
          <Alert severity="error">{query.error.message}</Alert>
        ) : (
          <>
            <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
              <Typography variant="caption" color="text.secondary" sx={{ mr: "auto" }}>
                Ajat Helsingin aikaa. Tarkista, että laitteiden aikavyöhyke on sama.
              </Typography>
              <Tooltip title="Päivitä">
                <span>
                  <IconButton
                    size="small"
                    aria-label="Päivitä aikataulut"
                    onClick={() => void query.refetch()}
                    disabled={query.isFetching}
                  >
                    {query.isFetching ? <CircularProgress size={18} /> : <RefreshIcon fontSize="small" />}
                  </IconButton>
                </span>
              </Tooltip>
            </Box>
            {scheduleGroups.map((group) => {
              const device = group.devices[0]!;
              const view = device.switchId === null
                ? null
                : getScheduleView(device.jobs, device.switchId, new Date(now), horizon);
              const coverageByDevice = group.devices.map((member) => {
                const memberView = member.switchId === null
                  ? null
                  : getScheduleView(member.jobs, member.switchId, new Date(now), horizon);
                return memberView && member.switchOn !== null && memberView.unsupportedJobs.length === 0
                  ? getOnPriceIntervalCoverage(
                    prices.map((slot) => ({ start: slot.time.valueOf(), end: slot.time.valueOf() + SLOT_DURATION_MS })),
                    member.switchOn,
                    now,
                    memberView.events,
                    member.timerEnd === null ? null : roundTimerEndForDisplay(member.timerEnd),
                  )
                  : null;
              });
              const hasTimeline = prices.length > 0 && coverageByDevice.every((coverage) => coverage !== null);
              const timelineSlots = hasTimeline
                ? prices.map((slot, slotIndex) => {
                  const coverage = coverageByDevice.map((values) => values![slotIndex]);
                  const state: Coverage = coverage.every((value) => value === "on")
                    ? "on"
                    : coverage.some((value) => value === "on" || value === "partial")
                      ? "partial"
                      : "off";
                  return { slot, state, start: slot.time.valueOf() };
                })
                : [];
              const runs = groupSlotRuns(
                timelineSlots,
                (item) => item.start,
                (previous, item) => previous.state === item.state,
              );
              const showTimeline = runs.some((run) => run.items[0]!.state !== "off");
              // Events past the price horizon (or all of them when there is no timeline).
              const listedEvents = (view?.events ?? []).filter((event) =>
                !showTimeline || event.time >= priceHorizonEnd,
              );
              const isGroup = group.devices.length > 1;

              const markersForSlot = (slot: PriceSlot) => {
                const slotStart = slot.time.valueOf();
                const slotEnd = slotStart + SLOT_DURATION_MS;
                const slotEvents = view?.events.filter((event) => event.time >= slotStart && event.time < slotEnd) ?? [];
                const timersEnding = group.devices.filter((member) => {
                  if (member.timerEnd === null || member.timerEnd <= now) return false;
                  const timerEnd = roundTimerEndForDisplay(member.timerEnd);
                  return timerEnd >= slotStart && timerEnd < slotEnd;
                });
                return groupScheduleMarkers([
                  ...slotEvents.map((event) => ({
                    switchOn: event.switchOn,
                    label: `${dayjs(event.time).tz("Europe/Helsinki").format("HH:mm")} ${event.switchOn ? "päälle" : "pois päältä"}${event.automatic ? " (ajastin)" : ""}`,
                  })),
                  ...timersEnding.map((member) => ({
                    switchOn: !member.switchOn,
                    label: `${member.deviceName}: ajastin päättyy ${formatTimerEnd(member.timerEnd!)}`,
                  })),
                ]);
              };

              return (
                <Box key={group.key} sx={{ py: 1.5, borderTop: "1px solid", borderColor: "divider" }}>
                  {device.error ? (
                    <Alert severity="error">{device.deviceName}: {device.error}</Alert>
                  ) : (
                    <>
                      {group.devices.map((member) => (
                        <Box key={member.deviceId} sx={{ mb: 1 }}>
                          <Box sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                            <Typography variant="subtitle2" color="primary.main" sx={{ fontWeight: 700, mr: "auto", minWidth: 0 }} noWrap>
                              {member.deviceName}
                            </Typography>
                            {member.switchOn !== null && (
                              <Chip
                                size="small"
                                sx={{ borderRadius: 1 }}
                                icon={member.switchOn ? <PowerIcon /> : <PowerOffIcon />}
                                label={member.switchOn ? "Päällä nyt" : "Pois nyt"}
                                color={member.switchOn ? "success" : "default"}
                                variant="outlined"
                              />
                            )}
                          </Box>
                          {member.timerEnd !== null && member.timerEnd > now && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              Nykyinen ajastin päättyy {formatTimerEnd(member.timerEnd)}
                            </Typography>
                          )}
                        </Box>
                      ))}
                      {isGroup && (
                        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                          Laitteilla on samat aikataulut.
                        </Typography>
                      )}

                      {device.jobs.length === 0 && (
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                          Ei aikatauluja.
                        </Typography>
                      )}

                      {showTimeline && (
                        <Box sx={{ mb: 1 }}>
                          {runs.map((run, runIndex) => {
                            const runKey = `${group.key}:${run.start}`;
                            const isOpen = openRuns.has(runKey);
                            const state = run.items[0]!.state;
                            const style = COVERAGE_STYLES[state];
                            const day = getHelsinkiDay(run.start);
                            const startsDay = runIndex === 0 || getHelsinkiDay(runs[runIndex - 1]!.start) !== day;
                            const runAverage = averagePrice(run.items.map((item) => item.slot))!;
                            const switchCount = run.items.reduce((count, item) => count + markersForSlot(item.slot).length, 0);
                            return (
                              <Box key={runKey}>
                                {startsDay && (
                                  <Typography
                                    variant="caption"
                                    color="text.secondary"
                                    display="block"
                                    sx={{ fontWeight: 700, textTransform: "uppercase", letterSpacing: 0.5, mt: runIndex === 0 ? 0 : 1, mb: 0.5 }}
                                  >
                                    {formatDayLabel(day, today)}
                                  </Typography>
                                )}
                                <ButtonBase
                                  onClick={() => toggleRun(runKey)}
                                  aria-expanded={isOpen}
                                  sx={{
                                    width: "100%",
                                    display: "flex",
                                    alignItems: "center",
                                    gap: 1,
                                    textAlign: "left",
                                    py: 0.75,
                                    pl: 1.25,
                                    pr: 0.5,
                                    mb: 0.5,
                                    borderLeft: "4px solid",
                                    borderColor: style.color,
                                    borderRadius: 1,
                                    bgcolor: state === "off" ? "transparent" : "action.hover",
                                  }}
                                >
                                  <Box sx={{ minWidth: 0, mr: "auto" }}>
                                    <Typography
                                      variant="body2"
                                      sx={{
                                        fontWeight: state === "off" ? 400 : 700,
                                        fontVariantNumeric: "tabular-nums",
                                        color: state === "off" ? "text.secondary" : "text.primary",
                                      }}
                                    >
                                      {formatTimeRange(run.start, run.end)}
                                    </Typography>
                                    <Typography variant="caption" color="text.secondary">
                                      {style.label} · {formatDuration(run.end - run.start)}
                                      {switchCount > 0 && state === "partial" ? ` · ${switchCount} kytkentää` : ""}
                                    </Typography>
                                  </Box>
                                  <Tag color={getTotalPriceColor(runAverage)} style={{ marginInlineEnd: 0 }}>
                                    {run.items.length > 1 ? "ka. " : ""}{formatPrice(runAverage)}
                                  </Tag>
                                  <ExpandMoreIcon
                                    fontSize="small"
                                    sx={{ color: "text.secondary", transition: "transform 150ms", transform: isOpen ? "rotate(180deg)" : "none" }}
                                  />
                                </ButtonBase>
                                {isOpen && (
                                  <Box sx={{ pl: 2.5, pr: 4.5, mb: 1 }}>
                                    {run.items.map(({ slot }) => (
                                      <Box
                                        key={slot.key}
                                        sx={{ display: "flex", alignItems: "center", gap: 1, py: 0.25 }}
                                      >
                                        <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums", width: 44 }}>
                                          {slot.time.tz("Europe/Helsinki").format("HH:mm")}
                                        </Typography>
                                        <Box sx={{ display: "flex", gap: 0.5, mr: "auto" }}>
                                          {markersForSlot(slot).map((marker) => (
                                            <Tooltip
                                              key={String(marker.switchOn)}
                                              title={<Box sx={{ whiteSpace: "pre-line" }}>{marker.labels.join("\n")}</Box>}
                                            >
                                              <Box component="span" role="img" aria-label={marker.labels.join("; ")} tabIndex={0} sx={{ display: "inline-flex" }}>
                                                <SwitchIcon switchOn={marker.switchOn} />
                                              </Box>
                                            </Tooltip>
                                          ))}
                                        </Box>
                                        <Typography variant="body2" color="text.secondary" sx={{ fontVariantNumeric: "tabular-nums" }}>
                                          {formatPrice(slot.price)}
                                        </Typography>
                                      </Box>
                                    ))}
                                  </Box>
                                )}
                              </Box>
                            );
                          })}
                          {isGroup && runs.some((run) => run.items[0]!.state === "partial") && (
                            <Typography variant="caption" color="text.secondary" display="block">
                              Osittain päällä: vain osa releistä tai vain osan jaksosta.
                            </Typography>
                          )}
                        </Box>
                      )}

                      {listedEvents.length > 0 && (
                        <Box sx={{ mb: 1 }}>
                          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                            {showTimeline ? "Myöhemmät kytkennät" : "Kytkennät"}
                          </Typography>
                          {listedEvents.map((event, index) => (
                            <Box key={`${event.jobId}-${event.time}-${index}`} sx={{ display: "flex", alignItems: "center", gap: 1 }}>
                              <SwitchIcon switchOn={event.switchOn} />
                              <Typography variant="body2" sx={{ fontVariantNumeric: "tabular-nums" }}>
                                {dayjs(event.time).tz("Europe/Helsinki").format("D.M. HH:mm")}{" "}
                                {event.switchOn ? "päälle" : "pois"}
                                {event.automatic ? " (ajastettu palautus)" : ""}
                              </Typography>
                            </Box>
                          ))}
                        </Box>
                      )}
                      {device.jobs.length > 0 && view?.events.length === 0 && view.unsupportedJobs.length === 0 && (
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
                          Ei kytkentöjä seuraavan 48 tunnin tai julkaistujen hintojen aikana.
                        </Typography>
                      )}

                      {group.devices.flatMap((member) => member.jobs.filter((job) => !job.enable).map((job) => (
                        <Typography key={`disabled-${member.deviceId}-${job.id}`} variant="caption" color="text.secondary" display="block" title={job.timespec}>
                          {isGroup ? `${member.deviceName}: ` : ""}
                          {describeDatedSchedule(job.timespec)
                            ? `${describeDatedSchedule(job.timespec)} (pois käytöstä)`
                            : `Aikataulu ${job.id} pois käytöstä: ${job.timespec}`}
                        </Typography>
                      )))}
                      {view?.laterJobs.map((job) => (
                        <Typography key={`later-${job.jobId}`} variant="caption" color="text.secondary" display="block">
                          {isGroup ? "Seuraava ajo" : `Aikataulun ${job.jobId} seuraava ajo`}: {dayjs(job.time).tz("Europe/Helsinki").format("D.M.YYYY HH:mm")}
                        </Typography>
                      ))}
                      {view?.unsupportedJobs.map((job) => (
                        <Alert key={`unsupported-${job.id}`} severity="warning" sx={{ mt: 1 }}>
                          Aikataulua {job.id} ei voida tulkita: {job.timespec}. {JSON.stringify(job.calls)}
                        </Alert>
                      ))}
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
