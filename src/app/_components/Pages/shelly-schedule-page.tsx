"use client";

import { api } from "@energyapp/trpc/react";
import { TimePeriod } from "@energyapp/shared/enums";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  FormGroup,
  Paper,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  ToggleButton,
  ToggleButtonGroup,
  Tooltip,
  Typography,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import AddCircleOutlineIcon from "@mui/icons-material/AddCircleOutline";
import { Tag } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import toast from "react-hot-toast";
import CurrentSchedules from "@energyapp/app/_components/Shelly/current-schedules";
import { getCheapestScheduleWindow, getCheapestScheduleWithMinimumHourBlocks, getNextNightRange, hasCompleteNightPrices } from "@energyapp/utils/cheapestScheduleWindow";

dayjs.extend(utc);
dayjs.extend(timezone);

const HELSINKI_TIMEZONE = "Europe/Helsinki";

const getSpotPriceColor = (price: number) =>
  price < 10 ? "green" : price < 15 ? "yellow" : price < 20 ? "orange" : "red";

type PriceSlot = {
  key: string;
  time: Dayjs;
  price: number;
};

type PriceRow = {
  key: string;
  slots: PriceSlot[];
  timeLabel: string;
  price: number;
};

const makePriceRows = (
  slots: PriceSlot[],
  interval: "15m" | "1h",
  today: string,
) => {
  const formatRowTime = (time: Dayjs) => {
    const localTime = time.tz(HELSINKI_TIMEZONE);
    return localTime.format("YYYY-MM-DD") === today
      ? localTime.format("HH:mm")
      : `${localTime.format("DD.MM")} ${localTime.format("HH:mm")}`;
  };

  if (interval === "15m") {
    return slots.map((slot): PriceRow => ({
      key: slot.key,
      slots: [slot],
      timeLabel: formatRowTime(slot.time),
      price: slot.price,
    }));
  }

  const groupedSlots = new Map<number, PriceSlot[]>();
  for (const slot of slots) {
    const hourStart = slot.time.tz(HELSINKI_TIMEZONE).startOf("hour").valueOf();
    const hourSlots = groupedSlots.get(hourStart) ?? [];
    hourSlots.push(slot);
    groupedSlots.set(hourStart, hourSlots);
  }

  return [...groupedSlots.entries()].map(([hourStart, hourSlots]): PriceRow => {
    const firstSlot = hourSlots[0]!.time;
    const lastSlot = hourSlots[hourSlots.length - 1]!.time.add(15, "minute");
    return {
      key: String(hourStart),
      slots: hourSlots,
      timeLabel: `${formatRowTime(firstSlot)}–${formatRowTime(lastSlot)}`,
      price:
        hourSlots.reduce((total, slot) => total + slot.price, 0) /
        hourSlots.length,
    };
  });
};

export default function ShellySchedulePage() {
  const router = useRouter();
  const { data: session, status: sessionStatus } = useSession();
  const userId = session?.user?.id;
  const [intervalMode, setIntervalMode] = useState<"15m" | "1h">("15m");
  const [nextNightOnly, setNextNightOnly] = useState(true);
  const [storedDeviceIds, setStoredDeviceIds] = useState<string[]>([]);
  const [selectionOwner, setSelectionOwner] = useState<string | null>(null);
  const [selectedSlots, setSelectedSlots] = useState<string[]>([]);
  const [turnOffImmediately, setTurnOffImmediately] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [previewOpen, setPreviewOpen] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [applyResult, setApplyResult] = useState<{
    success: boolean;
    message?: string;
    devices: Array<{
      deviceId: string;
      deviceName: string;
      status: "applied" | "restored" | "restore-failed" | "not-changed";
    }>;
  } | null>(null);

  const currentTime = dayjs(now);
  const today = currentTime.tz(HELSINKI_TIMEZONE).format("YYYY-MM-DD");
  const spotRangeQuery = api.spotPrice.getRange.useQuery(
    { timePeriod: TimePeriod.PT15M },
    { refetchInterval: 5 * 60 * 1000 },
  );
  const startTime = currentTime.tz(HELSINKI_TIMEZONE).startOf("hour");
  const endTime = spotRangeQuery.data?.max
    ? dayjs(spotRangeQuery.data.max).tz(HELSINKI_TIMEZONE).endOf("day")
    : startTime;
  const hasPriceHorizon = endTime.isAfter(startTime);
  const deviceQuery = api.shelly.getScheduleDevices.useQuery();
  const selectedDeviceIds = selectionOwner === userId && deviceQuery.data
    ? storedDeviceIds.filter((deviceId) =>
        deviceQuery.data.some((device) => device.accessId === deviceId),
      )
    : [];
  const groupQuery = api.shelly.getGroups.useQuery();
  const priceQuery = api.spotPrice.get.useQuery(
    {
      timePeriod: TimePeriod.PT15M,
      startTime,
      endTime,
    },
    { enabled: hasPriceHorizon, refetchInterval: 5 * 60 * 1000 },
  );
  const previewMutation = api.shelly.previewScheduleReplacement.useMutation();
  const applyMutation = api.shelly.applyScheduleReplacement.useMutation();
  const utils = api.useUtils();

  const schedulePriceSlots = useMemo(
    () =>
      (priceQuery.data?.prices ?? []).flatMap((price) => {
        if (!price.time) return [];
        const time = dayjs(price.time);
        if (time.valueOf() + 15 * 60 * 1000 <= now) return [];
        return [
          {
            key: time.toISOString(),
            time,
            price: price.price_with_tax,
          },
        ];
      }),
    [priceQuery.data, now],
  );
  const priceSlots = schedulePriceSlots.filter((slot) => slot.time.valueOf() > now);
  const night = getNextNightRange(now);
  const visibleSlots = nextNightOnly
    ? priceSlots.filter((slot) => slot.time.valueOf() >= night.start && slot.time.valueOf() < night.end)
    : priceSlots;
  const completeNight = hasCompleteNightPrices(priceSlots, night.start, night.end, now);
  const priceRows = useMemo(
    () => makePriceRows(visibleSlots, intervalMode, today),
    [visibleSlots, intervalMode, today],
  );
  const cheapestWindows = ([1, 2, 3] as const).map((hours) => ({
    hours,
    slots: nextNightOnly && !completeNight ? [] : getCheapestScheduleWindow(visibleSlots, hours),
  }));
  const cheapestMixedWindows = ([2, 3, 4] as const).map((hours) => ({
    hours,
    slots: nextNightOnly && !completeNight ? [] : getCheapestScheduleWithMinimumHourBlocks(visibleSlots, hours),
  }));
  const selectedSlotSet = new Set(selectedSlots);
  const selectedIntervals = priceSlots.filter(
    (slot) => selectedSlotSet.has(slot.key) && slot.time.isAfter(currentTime),
  );
  const replacementInput = {
    deviceIds: selectedDeviceIds,
    selectedSlots: selectedIntervals.map((slot) => slot.key),
  };
  const preview = previewMutation.data;

  useEffect(() => {
    if (!userId || !deviceQuery.isSuccess || selectionOwner === userId) return;

    let restoredIds: string[] = [];
    try {
      const saved = localStorage.getItem(`shelly-schedule-devices:${userId}`);
      const parsed: unknown = saved ? JSON.parse(saved) : [];
      if (Array.isArray(parsed)) {
        const availableIds = new Set(deviceQuery.data.map((device) => device.accessId));
        restoredIds = [...new Set(parsed.filter(
          (deviceId): deviceId is string =>
            typeof deviceId === "string" && availableIds.has(deviceId),
        ))];
      }
    } catch {
      restoredIds = [];
    }
    setStoredDeviceIds(restoredIds);
    setSelectionOwner(userId);
  }, [userId, deviceQuery.data, deviceQuery.isSuccess, selectionOwner]);

  const updateDevices = (deviceIds: string[]) => {
    setStoredDeviceIds(deviceIds);
    setPageError(null);
    setApplyResult(null);
    previewMutation.reset();
    if (userId) {
      try {
        localStorage.setItem(`shelly-schedule-devices:${userId}`, JSON.stringify(deviceIds));
      } catch {
        return;
      }
    }
  };

  const updateSlots = (slotKeys: string[]) => {
    setSelectedSlots(slotKeys);
    setPageError(null);
    setApplyResult(null);
    previewMutation.reset();
  };

  const toggleDevice = (deviceId: string, checked: boolean) => {
    updateDevices(
      checked
        ? [...new Set([...selectedDeviceIds, deviceId])]
        : selectedDeviceIds.filter((selectedId) => selectedId !== deviceId),
    );
  };

  const toggleGroup = (deviceIds: string[]) => {
    const groupIds = new Set(deviceIds);
    const isSelected = deviceIds.every((deviceId) =>
      selectedDeviceIds.includes(deviceId),
    );
    updateDevices(
      isSelected
        ? selectedDeviceIds.filter((deviceId) => !groupIds.has(deviceId))
        : [...new Set([...selectedDeviceIds, ...deviceIds])],
    );
  };

  const toggleRow = (row: PriceRow) => {
    const eligibleSlots = row.slots.filter((slot) =>
      slot.time.isAfter(currentTime),
    );
    if (eligibleSlots.length === 0) return;

    const allSelected = eligibleSlots.every((slot) =>
      selectedSlotSet.has(slot.key),
    );
    updateSlots(
      allSelected
        ? selectedSlots.filter(
            (key) => !eligibleSlots.some((slot) => slot.key === key),
          )
        : [
            ...new Set([
              ...selectedSlots,
              ...eligibleSlots.map((slot) => slot.key),
            ]),
          ],
    );
  };

  const toggleRowFromKeyboard = (
    event: React.KeyboardEvent<HTMLTableRowElement>,
    row: PriceRow,
  ) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      toggleRow(row);
    }
  };

  const selectAllFutureSlots = () => {
    updateSlots(
      visibleSlots
        .filter((slot) => slot.time.isAfter(currentTime))
        .map((slot) => slot.key),
    );
  };

  const reportError = (error: unknown, fallback: string) => {
    const message = error instanceof Error ? error.message : fallback;
    setPageError(message);
    toast.error(message);
  };

  const previewReplacement = async () => {
    setPageError(null);
    setApplyResult(null);
    try {
      const result = await previewMutation.mutateAsync(replacementInput);
      if (result.devices.length > 0) setPreviewOpen(true);
    } catch (error) {
      reportError(error, "Aikataulun esikatselu epäonnistui.");
    }
  };

  const applyReplacement = async () => {
    setPreviewOpen(false);
    setPageError(null);
    try {
      const result = await applyMutation.mutateAsync({
        ...replacementInput,
        turnOffImmediately,
      });
      setApplyResult(result);
      if (result.success) {
        void utils.shelly.getCurrentSchedules.invalidate();
        toast.success("Aikataulut korvattiin valituilla Shelly-laitteilla.");
      } else {
        reportError(
          result.message ?? "Aikataulun korvaus epäonnistui.",
          "Aikataulun korvaus epäonnistui.",
        );
      }
    } catch (error) {
      reportError(error, "Aikataulun korvaus epäonnistui.");
    }
  };

  const devices = deviceQuery.data ?? [];
  const groups = groupQuery.data ?? [];
  const availableDeviceIds = new Set(devices.map((device) => device.accessId));

  useEffect(() => {
    const timerId = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timerId);
  }, []);

  return (
    <Box
      sx={{ width: "100%", maxWidth: 960, mx: "auto", color: "text.primary" }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 3 }}>
        <Button
          aria-label="Takaisin Shelly-laitteisiin"
          onClick={() => router.push("/consumptions/shelly")}
          startIcon={<ArrowBackIcon />}
        >
          Shelly-laitteet
        </Button>
        <Typography variant="h5" component="h1" sx={{ ml: "auto" }}>
          Spot-ajastus
        </Typography>
      </Box>

      {pageError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {pageError}
        </Alert>
      )}
      <Box sx={{ mb: 3 }}>
        <Typography variant="subtitle1" sx={{ mb: 1, fontWeight: 700 }}>
          1. Valitse laitteet
        </Typography>
        {sessionStatus === "loading" || groupQuery.isLoading || deviceQuery.isLoading || (Boolean(userId) && selectionOwner !== userId && deviceQuery.isSuccess) ? (
          <Typography color="text.secondary">
            Ladataan Shelly-laitteita...
          </Typography>
        ) : devices.length === 0 ? (
          <Alert severity="info">Shelly-laitteita ei löytynyt.</Alert>
        ) : (
          <>
            {groups.length > 0 && (
              <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mb: 1 }}>
                {groups.map((group) => {
                  const groupDeviceIds = group.devices
                    .map((device) => device.accessId)
                    .filter((deviceId) => availableDeviceIds.has(deviceId));
                  const isSelected =
                    groupDeviceIds.length > 0 &&
                    groupDeviceIds.every((deviceId) =>
                      selectedDeviceIds.includes(deviceId),
                    );
                  return (
                    <Button
                      key={group.groupKey}
                      size="small"
                      variant={isSelected ? "contained" : "outlined"}
                      onClick={() => toggleGroup(groupDeviceIds)}
                      disabled={groupDeviceIds.length === 0}
                    >
                      {group.name}
                    </Button>
                  );
                })}
              </Box>
            )}
            <FormGroup
              row
              sx={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))",
              }}
            >
              {devices.map((device) => (
                <FormControlLabel
                  key={device.accessId}
                  control={
                    <Checkbox
                      checked={selectedDeviceIds.includes(device.accessId)}
                      onChange={(event) =>
                        toggleDevice(device.accessId, event.target.checked)
                      }
                    />
                  }
                  label={
                    <Box>
                      <Typography variant="body2">
                        {device.accessName}
                      </Typography>
                      {!device.hasIpAddress && (
                        <Typography variant="caption" color="warning.main">
                          Yksityinen IPv4-osoite puuttuu
                        </Typography>
                      )}
                    </Box>
                  }
                />
              ))}
            </FormGroup>
          </>
        )}
      </Box>

      <CurrentSchedules deviceIds={selectedDeviceIds} prices={schedulePriceSlots} now={now} />

      <Typography variant="body2" color="text.secondary" sx={{ mb: 1 }}>
        Tulevat spot-hinnat{" "}
        {currentTime.tz(HELSINKI_TIMEZONE).format("D.M. HH:mm")} alkaen
        {spotRangeQuery.data?.max
          ? `, julkaistu ${dayjs(spotRangeQuery.data.max).tz(HELSINKI_TIMEZONE).format("D.M.")} asti`
          : ""}
      </Typography>
      <Box
        sx={{
          display: "flex",
          gap: 2,
          alignItems: "center",
          flexWrap: "wrap",
          mb: 2,
        }}
      >
        <ToggleButtonGroup
          size="small"
          exclusive
          value={intervalMode}
          onChange={(_event, value: "15m" | "1h" | null) => {
            if (value) setIntervalMode(value);
          }}
          aria-label="Hintavälin tarkkuus"
        >
          <ToggleButton value="15m">15 min</ToggleButton>
          <ToggleButton value="1h">Tunti</ToggleButton>
        </ToggleButtonGroup>
        <FormControlLabel
          control={
            <Switch
              checked={nextNightOnly}
              onChange={(event) => {
                setNextNightOnly(event.target.checked);
                updateSlots([]);
              }}
            />
          }
          label="Seuraava yö (22–07)"
        />
        <Box sx={{ display: "flex", gap: 1, ml: "auto" }}>
          <Button
            size="small"
            onClick={selectAllFutureSlots}
            disabled={!visibleSlots.length}
          >
            Valitse tulevat
          </Button>
          <Button
            size="small"
            onClick={() => updateSlots([])}
            disabled={!selectedSlots.length}
          >
            Tyhjennä
          </Button>
        </Box>
      </Box>

      <Box sx={{ display: "grid", gridTemplateColumns: "auto minmax(0, 1fr)", alignItems: "center", gap: 1, mb: 2 }}>
        <Typography variant="body2" color="text.secondary">
          Halvin yhtenäinen jakso:
        </Typography>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {cheapestWindows.map(({ hours, slots }) => (
            <Button
              key={hours}
              size="small"
              variant="outlined"
              disabled={slots.length === 0}
              onClick={() => updateSlots(slots.map((slot) => slot.key))}
            >
              {hours} h
            </Button>
          ))}
        </Box>
        <Typography variant="body2" color="text.secondary">
          Halvin yhdistelmä (1h):
        </Typography>
        <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
          {cheapestMixedWindows.map(({ hours, slots }) => (
            <Button
              key={hours}
              size="small"
              variant="outlined"
              disabled={slots.length === 0}
              onClick={() => updateSlots(slots.map((slot) => slot.key))}
            >
              {hours} h
            </Button>
          ))}
        </Box>
      </Box>

      {nextNightOnly && !completeNight && !priceQuery.isLoading && (
        <Alert severity="info" sx={{ mb: 2 }}>
          Kaikkia yön jäljellä olevia hintoja ei ole saatavilla. Halvimmat jaksot näytetään, kun hinnat ovat valmiit.
        </Alert>
      )}

      <TableContainer
        component={Paper}
        variant="outlined"
        sx={{ maxHeight: "54vh", mb: 2 }}
      >
        <Table size="small" stickyHeader aria-label="Sähkön spot-hinnat">
          <TableHead>
            <TableRow>
              <TableCell padding="checkbox" />
              <TableCell>Aika</TableCell>
              <TableCell align="right">Sähkön hinta</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {spotRangeQuery.isLoading ||
            (hasPriceHorizon && priceQuery.isLoading) ? (
              <TableRow>
                <TableCell colSpan={3}>Ladataan hintoja...</TableCell>
              </TableRow>
            ) : !hasPriceHorizon ? (
              <TableRow>
                <TableCell colSpan={3}>
                  Tulevia spot-hintoja ei ole vielä julkaistu.
                </TableCell>
              </TableRow>
            ) : priceRows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={3}>
                  Tulevia spot-hintoja ei löytynyt.
                </TableCell>
              </TableRow>
            ) : (
              priceRows.map((row) => {
                const eligibleSlots = row.slots.filter((slot) =>
                  slot.time.isAfter(currentTime),
                );
                const checked =
                  eligibleSlots.length > 0 &&
                  eligibleSlots.every((slot) => selectedSlotSet.has(slot.key));
                const indeterminate =
                  !checked &&
                  eligibleSlots.some((slot) => selectedSlotSet.has(slot.key));
                return (
                  <TableRow
                    hover
                    key={row.key}
                    selected={checked}
                    role="checkbox"
                    aria-checked={checked}
                    tabIndex={eligibleSlots.length > 0 ? 0 : -1}
                    onClick={() => toggleRow(row)}
                    onKeyDown={(event) => toggleRowFromKeyboard(event, row)}
                    sx={{
                      cursor: eligibleSlots.length > 0 ? "pointer" : "default",
                      opacity: eligibleSlots.length === 0 ? 0.48 : 1,
                      "& .MuiTableCell-root": { py: 1.25 },
                    }}
                  >
                    <TableCell padding="checkbox">
                      <Checkbox
                        size="small"
                        checked={checked}
                        indeterminate={indeterminate}
                        disabled={eligibleSlots.length === 0}
                        onChange={() => toggleRow(row)}
                        onClick={(event) => event.stopPropagation()}
                        inputProps={{
                          "aria-label": `Valitse aikaväli ${row.timeLabel}`,
                        }}
                      />
                    </TableCell>
                    <TableCell>{row.timeLabel}</TableCell>
                    <TableCell align="right">
                      <Tag color={getSpotPriceColor(row.price)}>
                        {row.price.toLocaleString("fi-FI", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })} c/kWh
                      </Tag>
                    </TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </TableContainer>

      <Box
        sx={{ display: "flex", alignItems: "center", gap: 2, flexWrap: "wrap" }}
      >
        <Typography color="text.secondary">
          {selectedDeviceIds.length} laitetta · {selectedIntervals.length} × 15
          min valittu
        </Typography>
        <Button
          variant="contained"
          onClick={previewReplacement}
          disabled={
            selectedDeviceIds.length === 0 ||
            selectedIntervals.length === 0 ||
            previewMutation.isLoading ||
            applyMutation.isLoading
          }
        >
          {previewMutation.isLoading
            ? "Haetaan aikatauluja..."
            : "Korvaa aikataulut"}
        </Button>
      </Box>

      {applyResult && !applyResult.success && (
        <Box sx={{ mt: 2 }}>
          {applyResult.devices.map((device) => (
            <Typography
              key={device.deviceId}
              variant="body2"
              color="text.secondary"
            >
              {device.deviceName}:{" "}
              {device.status === "restored"
                ? "vanha aikataulu palautettu"
                : device.status === "restore-failed"
                  ? "palautus epäonnistui, tarkista laite"
                  : "ei muutettu"}
            </Typography>
          ))}
        </Box>
      )}

      <Dialog
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        fullWidth
        maxWidth="sm"
      >
        <DialogTitle>Vahvista aikataulujen korvaus</DialogTitle>
        <DialogContent>
          {preview?.devices.some((device) => !device.canApply) && (
            <Alert severity="warning" sx={{ mb: 2 }}>
              Shelly sallii enintään 20 aikataulua laitetta kohden. Valinta
              ylittää tämän rajan ainakin yhdellä laitteella. Vähennä erillisten
              aikajaksojen määrää.
            </Alert>
          )}
          <Typography sx={{ mb: 2 }}>
            Valittujen laitteiden nykyiset aikataulut poistetaan ja korvataan
            alla näkyvillä kertaluonteisilla kytkennöillä. Jos luonti
            epäonnistuu, sovellus yrittää palauttaa aiemmat aikataulut ja
            releiden tilan.
          </Typography>
          <FormControlLabel
            control={
              <Switch
                checked={turnOffImmediately}
                onChange={(event) =>
                  setTurnOffImmediately(event.target.checked)
                }
              />
            }
            label="Kytke releet heti pois päältä"
          />
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 2 }}>
            Oletuksena releiden nykytila säilyy ensimmäiseen ajastettuun
            kytkentään asti.
          </Typography>
          {selectedIntervals.length > 0 && (
            <Box sx={{ mb: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 0.5 }}>
                Valitut hintajaksot
              </Typography>
              <Box sx={{ maxHeight: 180, overflowY: "auto" }}>
                {selectedIntervals.map((slot) => {
                  const localTime = slot.time.tz(HELSINKI_TIMEZONE);
                  const timeLabel =
                    localTime.format("YYYY-MM-DD") === today
                      ? localTime.format("HH:mm")
                      : localTime.format("DD.MM HH:mm");

                  return (
                    <Box
                      key={slot.key}
                      sx={{
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: 1,
                        py: 0.25,
                      }}
                    >
                      <Typography variant="body2">{timeLabel}</Typography>
                      <Tag color={getSpotPriceColor(slot.price)}>
                        {slot.price.toLocaleString("fi-FI", {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })} c/kWh
                      </Tag>
                    </Box>
                  );
                })}
              </Box>
            </Box>
          )}
          {preview?.devices[0]?.events.length ? (
            <Box sx={{ mb: 2 }}>
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                Kytkentäajat kaikille valituille laitteille
              </Typography>
              <Box
                component="ul"
                sx={{ maxHeight: 240, overflowY: "auto", pl: 3, mb: 0 }}
              >
                {preview.devices[0].events.map((event) => (
                  <Typography
                    component="li"
                    variant="body2"
                    key={`${event.time}-${event.switchOn}`}
                  >
                    {event.time}: {event.switchOn
                      ? "Kytke päälle"
                      : "Kytke pois päältä"}
                  </Typography>
                ))}
              </Box>
            </Box>
          ) : null}
          {preview?.devices.length ? (
            <Box
              sx={{
                display: "flex",
                flexWrap: "wrap",
                gap: 2,
                mb: 0.5,
              }}
            >
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                <DeleteOutlineIcon fontSize="small" color="error" />
                <Typography variant="caption" color="text.secondary">
                  Nykyiset aikataulut
                </Typography>
              </Box>
              <Box sx={{ display: "flex", alignItems: "center", gap: 0.5 }}>
                <AddCircleOutlineIcon fontSize="small" color="success" />
                <Typography variant="caption" color="text.secondary">
                  Uudet aikataulut
                </Typography>
              </Box>
            </Box>
          ) : null}
          {preview?.devices.map((device) => (
            <Box
              key={device.deviceId}
              sx={{
                display: "flex",
                flexDirection: { xs: "column", sm: "row" },
                alignItems: { sm: "baseline" },
                gap: 0.5,
                py: 1,
                borderBottom: "1px solid",
                borderColor: "divider",
              }}
            >
              <Typography
                variant="body2"
                sx={{ fontWeight: 700, color: "primary.main", minWidth: 140 }}
              >
                {device.deviceName}
              </Typography>
              <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
                <Tooltip
                  title={`Nykyisiä aikatauluja poistetaan: ${device.existingScheduleCount}`}
                >
                  <Box
                    component="span"
                    aria-label={`Poistetaan ${device.existingScheduleCount} nykyistä aikataulua`}
                    sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                  >
                    <DeleteOutlineIcon fontSize="small" color="error" />
                    <Typography variant="body2">
                      {device.existingScheduleCount}
                    </Typography>
                  </Box>
                </Tooltip>
                <Tooltip
                  title={`Uusia aikatauluja luodaan: ${device.replacementScheduleCount}`}
                >
                  <Box
                    component="span"
                    aria-label={`Luodaan ${device.replacementScheduleCount} uutta aikataulua`}
                    sx={{ display: "inline-flex", alignItems: "center", gap: 0.5 }}
                  >
                    <AddCircleOutlineIcon fontSize="small" color="success" />
                    <Typography variant="body2">
                      {device.replacementScheduleCount}
                    </Typography>
                  </Box>
                </Tooltip>
              </Box>
            </Box>
          ))}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPreviewOpen(false)}>Peruuta</Button>
          <Button
            color="warning"
            variant="contained"
            onClick={applyReplacement}
            disabled={
              applyMutation.isLoading ||
              !preview?.devices.every((device) => device.canApply)
            }
          >
            {applyMutation.isLoading
              ? "Korvataan..."
              : "Korvaa aikataulut"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
