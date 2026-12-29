"use client";

import { api } from "@energyapp/trpc/react";
import { TimePeriod } from "@energyapp/shared/enums";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  FormControlLabel,
  IconButton,
  Link,
  MenuItem,
  TextField,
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
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import ArrowBackIcon from "@mui/icons-material/ArrowBack";
import DeleteOutlineIcon from "@mui/icons-material/DeleteOutline";
import AddCircleOutlineIcon from "@mui/icons-material/AddCircleOutline";
import CheckIcon from "@mui/icons-material/Check";
import CloseIcon from "@mui/icons-material/Close";
import WarningAmberIcon from "@mui/icons-material/WarningAmber";
import VisibilityIcon from "@mui/icons-material/Visibility";
import VisibilityOffIcon from "@mui/icons-material/VisibilityOff";
import EditIcon from "@mui/icons-material/Edit";
import { Tag } from "antd";
import dayjs, { type Dayjs } from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { useSession } from "next-auth/react";
import toast from "react-hot-toast";
import CurrentSchedules from "@energyapp/app/_components/Shelly/current-schedules";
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
import { getScheduledSelection } from "@energyapp/utils/shellyScheduleView";
import { calculateContractPrice, calculateSettingsPrice, findContractAt } from "@energyapp/utils/contractPrice";
import { useSettingsStore } from "@energyapp/app/_stores/settings/settings";
import { getCheapestScheduleWindow, getCheapestScheduleWithMinimumHourBlocks, getNextNightRange, hasCompleteNightPrices } from "@energyapp/utils/cheapestScheduleWindow";

dayjs.extend(utc);
dayjs.extend(timezone);

const HELSINKI_TIMEZONE = "Europe/Helsinki";

type PriceSlot = {
  key: string;
  time: Dayjs;
  /** Spot with VAT + transfer + electricity tax (+ spot margin), c/kWh. Used for everything on this page. */
  price: number;
  /** Spot price with VAT, c/kWh. Shown for reference only. */
  spotPrice: number;
  priceSource: "contract" | "settings";
};

type PriceRow = {
  key: string;
  day: string;
  slots: PriceSlot[];
  timeLabel: string;
  price: number;
  spotPrice: number;
};

const makePriceRows = (
  slots: PriceSlot[],
  interval: "15m" | "1h",
) => {
  const formatRowTime = (time: Dayjs) =>
    time.tz(HELSINKI_TIMEZONE).format("HH:mm");
  const formatRowDay = (time: Dayjs) =>
    time.tz(HELSINKI_TIMEZONE).format("YYYY-MM-DD");

  if (interval === "15m") {
    return slots.map((slot): PriceRow => ({
      key: slot.key,
      day: formatRowDay(slot.time),
      slots: [slot],
      timeLabel: formatRowTime(slot.time),
      price: slot.price,
      spotPrice: slot.spotPrice,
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
      day: formatRowDay(firstSlot),
      slots: hourSlots,
      timeLabel: `${formatRowTime(firstSlot)}–${formatRowTime(lastSlot)}`,
      price: averagePrice(hourSlots)!,
      spotPrice: averagePrice(hourSlots.map((slot) => ({ price: slot.spotPrice })))!,
    };
  });
};

export default function ShellySchedulePage() {
  const router = useRouter();
  const theme = useTheme();
  const isMobile = useMediaQuery(theme.breakpoints.down("sm"));
  const { data: session, status: sessionStatus } = useSession();
  const userId = session?.user?.id;
  const [intervalMode, setIntervalMode] = useState<"15m" | "1h">("15m");
  const [nextNightOnly, setNextNightOnly] = useState(true);
  const [storedDeviceIds, setStoredDeviceIds] = useState<string[]>([]);
  const [selectionOwner, setSelectionOwner] = useState<string | null>(null);
  const [selectedSlots, setSelectedSlots] = useState<string[]>([]);
  // False until the user changes the selection: until then it follows the devices' current schedules.
  const [slotsTouched, setSlotsTouched] = useState(false);
  const [turnOffImmediately, setTurnOffImmediately] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [meteringPointEan, setMeteringPointEan] = useState<string | undefined>();
  const [meteringPointOwner, setMeteringPointOwner] = useState<string | null>(null);
  const priceSettings = useSettingsStore((state) => state.settings);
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
  const hiddenQuery = api.shelly.getScheduleHidden.useQuery();
  const [editHidden, setEditHidden] = useState(false);
  const [showHidden, setShowHidden] = useState(false);
  const setHiddenMutation = api.shelly.setScheduleHidden.useMutation({
    onMutate: async ({ itemType, itemKey, hidden }) => {
      await utils.shelly.getScheduleHidden.cancel();
      const previous = utils.shelly.getScheduleHidden.getData();
      const toggle = (keys: string[]) =>
        hidden ? [...new Set([...keys, itemKey])] : keys.filter((key) => key !== itemKey);
      utils.shelly.getScheduleHidden.setData(undefined, (data) => {
        const current = data ?? { deviceIds: [], groupKeys: [] };
        return itemType === "DEVICE"
          ? { ...current, deviceIds: toggle(current.deviceIds) }
          : { ...current, groupKeys: toggle(current.groupKeys) };
      });
      return { previous };
    },
    onError: (_error, _input, context) => {
      utils.shelly.getScheduleHidden.setData(undefined, context?.previous);
      toast.error("Piilotuksen tallennus epäonnistui.");
    },
    onSettled: () => void utils.shelly.getScheduleHidden.invalidate(),
  });
  const priceQuery = api.spotPrice.get.useQuery(
    {
      timePeriod: TimePeriod.PT15M,
      startTime,
      endTime,
    },
    { enabled: hasPriceHorizon, refetchInterval: 5 * 60 * 1000 },
  );
  const contractQuery = api.contract.getPricingContracts.useQuery(
    {
      startTime: startTime.toISOString(),
      endTime: endTime.toISOString(),
      meteringPointEan,
    },
    {
      enabled: hasPriceHorizon && Boolean(userId) && meteringPointOwner === userId,
      refetchOnWindowFocus: false,
    },
  );
  const contractsPending =
    hasPriceHorizon &&
    Boolean(userId) &&
    (meteringPointOwner !== userId || contractQuery.isInitialLoading);
  const previewMutation = api.shelly.previewScheduleReplacement.useMutation();
  const applyMutation = api.shelly.applyScheduleReplacement.useMutation();
  const utils = api.useUtils();

  const contracts = contractQuery.data?.contracts;
  const schedulePriceSlots = useMemo(
    () =>
      (priceQuery.data?.prices ?? []).flatMap((price): PriceSlot[] => {
        if (!price.time) return [];
        const time = dayjs(price.time);
        const timestamp = time.valueOf();
        if (timestamp + SLOT_DURATION_MS <= now) return [];
        const contract = contracts ? findContractAt(contracts, timestamp) : undefined;
        return [
          {
            key: time.toISOString(),
            time,
            price: contract
              ? calculateContractPrice(price.price, timestamp, contract)
              : calculateSettingsPrice(price.price_with_tax, timestamp, priceSettings),
            spotPrice: price.price_with_tax,
            priceSource: contract ? "contract" : "settings",
          },
        ];
      }),
    [priceQuery.data, now, contracts, priceSettings],
  );
  const settingsPricedCount = schedulePriceSlots.filter(
    (slot) => slot.priceSource === "settings",
  ).length;
  const meteringPoints = contractQuery.data?.meteringPoints ?? [];
  const priceSlots = schedulePriceSlots.filter((slot) => slot.time.valueOf() > now);
  const night = getNextNightRange(now);
  const visibleSlots = nextNightOnly
    ? priceSlots.filter((slot) => slot.time.valueOf() >= night.start && slot.time.valueOf() < night.end)
    : priceSlots;
  const completeNight = hasCompleteNightPrices(priceSlots, night.start, night.end, now);
  const priceRows = useMemo(
    () => makePriceRows(visibleSlots, intervalMode),
    [visibleSlots, intervalMode],
  );
  const cheapestWindows = ([1, 2, 3] as const).map((hours) => ({
    hours,
    slots: contractsPending || (nextNightOnly && !completeNight) ? [] : getCheapestScheduleWindow(visibleSlots, hours),
  }));
  const cheapestMixedWindows = ([2, 3, 4] as const).map((hours) => ({
    hours,
    slots: contractsPending || (nextNightOnly && !completeNight) ? [] : getCheapestScheduleWithMinimumHourBlocks(visibleSlots, hours),
  }));
  const selectedSlotSet = new Set(selectedSlots);
  const scheduleQuery = api.shelly.getCurrentSchedules.useQuery(
    { deviceIds: selectedDeviceIds },
    { enabled: selectedDeviceIds.length > 0 && selectedDeviceIds.length <= 20, refetchOnWindowFocus: false },
  );
  const scheduleData =
    scheduleQuery.data &&
    scheduleQuery.data.length === selectedDeviceIds.length &&
    scheduleQuery.data.every((device) => selectedDeviceIds.includes(device.deviceId))
      ? scheduleQuery.data
      : undefined;
  // undefined: not known yet; null: the schedules couldn't be read or interpreted.
  const scheduledSelection = useMemo(() => {
    if (!scheduleData) return undefined;
    const spans = schedulePriceSlots
      .filter((slot) => slot.time.valueOf() > now)
      .map((slot) => ({ key: slot.key, start: slot.time.valueOf(), end: slot.time.valueOf() + SLOT_DURATION_MS }));
    if (spans.length === 0) return undefined;
    return getScheduledSelection(scheduleData, spans, now);
  }, [scheduleData, schedulePriceSlots, now]);
  const visibleSlotKeys = new Set(visibleSlots.map((slot) => slot.key));
  const hiddenScheduledCount = scheduledSelection
    ? scheduledSelection.keys.filter((key) => !visibleSlotKeys.has(key)).length
    : 0;
  const selectedIntervals = priceSlots.filter(
    (slot) => selectedSlotSet.has(slot.key) && slot.time.isAfter(currentTime),
  );
  const replacementInput = {
    deviceIds: selectedDeviceIds,
    selectedSlots: selectedIntervals.map((slot) => slot.key),
  };
  const preview = previewMutation.data;
  const selectedAveragePrice = averagePrice(selectedIntervals);
  const selectedRuns = groupSlotRuns(selectedIntervals, (slot) => slot.time.valueOf());
  const isCurrentSelection = (slots: PriceSlot[]) =>
    slots.length > 0 &&
    slots.length === selectedSlots.length &&
    slots.every((slot) => selectedSlotSet.has(slot.key));

  useEffect(() => {
    if (slotsTouched || scheduledSelection === undefined) return;
    setSelectedSlots(scheduledSelection?.keys ?? []);
  }, [scheduledSelection, slotsTouched]);

  useEffect(() => {
    if (!userId || meteringPointOwner === userId) return;
    let saved: string | undefined;
    try {
      saved = localStorage.getItem(`shelly-schedule-metering-point:${userId}`) ?? undefined;
    } catch {
      saved = undefined;
    }
    setMeteringPointEan(saved);
    setMeteringPointOwner(userId);
  }, [userId, meteringPointOwner]);

  const updateMeteringPoint = (ean: string) => {
    setMeteringPointEan(ean);
    resetSlots();
    if (userId) {
      try {
        localStorage.setItem(`shelly-schedule-metering-point:${userId}`, ean);
      } catch {
        return;
      }
    }
  };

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
    if (!slotsTouched) setSelectedSlots([]);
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
    setSlotsTouched(true);
    setPageError(null);
    setApplyResult(null);
    previewMutation.reset();
  };

  // Back to following the devices' current schedules.
  const resetSlots = () => {
    setSelectedSlots(scheduledSelection?.keys ?? []);
    setSlotsTouched(false);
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
  const hiddenDeviceIds = new Set(hiddenQuery.data?.deviceIds ?? []);
  const hiddenGroupKeys = new Set(hiddenQuery.data?.groupKeys ?? []);
  const groupDeviceIdsOf = (group: (typeof groups)[number]) =>
    group.devices.map((device) => device.accessId).filter((deviceId) => availableDeviceIds.has(deviceId));
  const isGroupSelected = (group: (typeof groups)[number]) => {
    const ids = groupDeviceIdsOf(group);
    return ids.length > 0 && ids.every((deviceId) => selectedDeviceIds.includes(deviceId));
  };
  // Hidden items stay visible while selected, so the page always shows what will be timed.
  const listAll = editHidden || showHidden;
  const visibleGroups = groups.filter(
    (group) => listAll || !hiddenGroupKeys.has(group.groupKey) || isGroupSelected(group),
  );
  const visibleDevices = devices.filter(
    (device) => listAll || !hiddenDeviceIds.has(device.accessId) || selectedDeviceIds.includes(device.accessId),
  );
  const hiddenCount =
    groups.filter((group) => hiddenGroupKeys.has(group.groupKey)).length +
    devices.filter((device) => hiddenDeviceIds.has(device.accessId)).length;
  const toggleHidden = (itemType: "DEVICE" | "GROUP", itemKey: string, hidden: boolean) =>
    setHiddenMutation.mutate({ itemType, itemKey, hidden });

  useEffect(() => {
    const timerId = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timerId);
  }, []);

  const sectionSx = {
    p: { xs: 1.5, sm: 2 },
    mb: 2,
    borderRadius: 2,
  } as const;
  const sectionTitleSx = { mb: 1.5, fontWeight: 700 } as const;
  const presetGroups = [
    { label: "Halvin yhtenäinen jakso", windows: cheapestWindows },
    { label: "Halvimmat tunnit yhdistelmänä", windows: cheapestMixedWindows },
  ];
  const devicesWithoutIp = visibleDevices.filter((device) => !device.hasIpAddress && !device.behindAccessPoint);
  const devicesBehindAccessPoint = visibleDevices.filter((device) => device.behindAccessPoint);
  const devicesLoading =
    sessionStatus === "loading" ||
    groupQuery.isLoading ||
    deviceQuery.isLoading ||
    (Boolean(userId) && selectionOwner !== userId && deviceQuery.isSuccess);
  const canPreview =
    selectedDeviceIds.length > 0 &&
    selectedIntervals.length > 0 &&
    !previewMutation.isLoading &&
    !applyMutation.isLoading;

  return (
    <Box
      sx={{ width: "100%", maxWidth: 960, mx: "auto", color: "text.primary" }}
    >
      <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 2 }}>
        <Button
          aria-label="Takaisin Shelly-laitteisiin"
          onClick={() => router.push("/consumptions/shelly")}
          startIcon={<ArrowBackIcon />}
          sx={{ ml: -1 }}
        >
          Shelly
        </Button>
        <Typography
          variant="h5"
          component="h1"
          sx={{ ml: "auto", fontSize: { xs: "1.25rem", sm: "1.5rem" } }}
        >
          Spot-ajastus
        </Typography>
      </Box>

      {pageError && (
        <Alert severity="error" sx={{ mb: 2 }}>
          {pageError}
        </Alert>
      )}

      <Paper variant="outlined" sx={sectionSx}>
        <Box sx={{ display: "flex", alignItems: "center", justifyContent: "space-between", mb: 1.5 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
            1. Valitse laitteet
          </Typography>
          {devices.length > 0 && (
            <Button
              size="small"
              startIcon={editHidden ? <CheckIcon /> : <EditIcon />}
              onClick={() => setEditHidden((value) => !value)}
            >
              {editHidden ? "Valmis" : "Muokkaa"}
            </Button>
          )}
        </Box>
        {devicesLoading ? (
          <Typography color="text.secondary">
            Ladataan Shelly-laitteita...
          </Typography>
        ) : devices.length === 0 ? (
          <Alert severity="info">Shelly-laitteita ei löytynyt.</Alert>
        ) : (
          <>
            {editHidden && (
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
                Valitse, mitkä ryhmät ja laitteet näytetään. Piilotetut saa esiin myös myöhemmin.
              </Typography>
            )}
            {visibleGroups.length > 0 && (
              <>
                <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                  Ryhmät
                </Typography>
                <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap", mb: 1.5 }}>
                  {visibleGroups.map((group) => {
                    const groupDeviceIds = groupDeviceIdsOf(group);
                    const isHidden = hiddenGroupKeys.has(group.groupKey);
                    if (editHidden) {
                      return (
                        <Chip
                          sx={{ borderRadius: 1, opacity: isHidden ? 0.55 : 1 }}
                          key={group.groupKey}
                          label={group.name}
                          clickable
                          variant="outlined"
                          icon={isHidden ? <VisibilityOffIcon /> : <VisibilityIcon />}
                          onClick={() => toggleHidden("GROUP", group.groupKey, !isHidden)}
                          aria-pressed={!isHidden}
                        />
                      );
                    }
                    const isSelected = isGroupSelected(group);
                    return (
                      <Chip
                        sx={{ borderRadius: 1, opacity: isHidden && !isSelected ? 0.6 : 1 }}
                        key={group.groupKey}
                        label={group.name}
                        clickable
                        color={isSelected ? "secondary" : "default"}
                        variant={isSelected ? "filled" : "outlined"}
                        icon={isSelected ? <CheckIcon /> : undefined}
                        onClick={() => toggleGroup(groupDeviceIds)}
                        disabled={groupDeviceIds.length === 0}
                        aria-pressed={isSelected}
                      />
                    );
                  })}
                </Box>
              </>
            )}
            {visibleDevices.length > 0 && (
              <>
                {visibleGroups.length > 0 && (
                  <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                    Laitteet
                  </Typography>
                )}
                <Box sx={{ display: "flex", gap: 1, flexWrap: "wrap" }}>
                  {visibleDevices.map((device) => {
                    const isHidden = hiddenDeviceIds.has(device.accessId);
                    if (editHidden) {
                      return (
                        <Chip
                          sx={{ borderRadius: 1, opacity: isHidden ? 0.55 : 1 }}
                          key={device.accessId}
                          label={device.accessName}
                          clickable
                          variant="outlined"
                          icon={isHidden ? <VisibilityOffIcon /> : <VisibilityIcon />}
                          onClick={() => toggleHidden("DEVICE", device.accessId, !isHidden)}
                          aria-pressed={!isHidden}
                        />
                      );
                    }
                    const isSelected = selectedDeviceIds.includes(device.accessId);
                    return (
                      <Chip
                        sx={{ borderRadius: 1, opacity: isHidden && !isSelected ? 0.6 : 1 }}
                        key={device.accessId}
                        label={device.accessName}
                        clickable
                        color={isSelected ? "primary" : "default"}
                        variant={isSelected ? "filled" : "outlined"}
                        icon={
                          isSelected ? (
                            <CheckIcon />
                          ) : !device.hasIpAddress ? (
                            <WarningAmberIcon color="warning" />
                          ) : undefined
                        }
                        onClick={() => toggleDevice(device.accessId, !isSelected)}
                        aria-pressed={isSelected}
                      />
                    );
                  })}
                </Box>
              </>
            )}
            {!editHidden && visibleGroups.length === 0 && visibleDevices.length === 0 && (
              <Typography variant="body2" color="text.secondary">
                Kaikki laitteet on piilotettu.
              </Typography>
            )}
            {!editHidden && hiddenCount > 0 && (
              <Button size="small" sx={{ mt: 1, px: 0.5 }} onClick={() => setShowHidden((value) => !value)}>
                {showHidden ? "Piilota piilotetut" : `${hiddenCount} piilotettua – näytä`}
              </Button>
            )}
            {devicesWithoutIp.length > 0 && (
              <Typography
                variant="caption"
                color="warning.main"
                display="flex"
                alignItems="center"
                gap={0.5}
                sx={{ mt: 1 }}
              >
                <WarningAmberIcon sx={{ fontSize: 14 }} />
                Yksityinen IPv4-osoite puuttuu:{" "}
                {devicesWithoutIp.map((device) => device.accessName).join(", ")}
              </Typography>
            )}
            {devicesBehindAccessPoint.length > 0 && (
              <Typography
                variant="caption"
                color="warning.main"
                display="flex"
                alignItems="center"
                gap={0.5}
                sx={{ mt: 1 }}
              >
                <WarningAmberIcon sx={{ fontSize: 14 }} />
                Toisen Shellyn tukiaseman takana ilman välitettyä porttia:{" "}
                {devicesBehindAccessPoint.map((device) => device.accessName).join(", ")}. Kytke kantaman
                laajennin päälle tukiasemana toimivasta Shellystä.
              </Typography>
            )}
          </>
        )}
      </Paper>

      <CurrentSchedules deviceIds={selectedDeviceIds} prices={schedulePriceSlots} now={now} />

      <Paper variant="outlined" sx={sectionSx}>
        <Typography variant="subtitle1" sx={{ ...sectionTitleSx, mb: 0.5 }}>
          2. Valitse ajat
        </Typography>
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1.5 }}>
          Hinnat (spot + siirto + sähkövero, sopimuksen marginaali){" "}
          {currentTime.tz(HELSINKI_TIMEZONE).format("D.M. HH:mm")} alkaen
          {spotRangeQuery.data?.max
            ? `, julkaistu ${dayjs(spotRangeQuery.data.max).tz(HELSINKI_TIMEZONE).format("D.M.")} asti`
            : ""}
        </Typography>

        {meteringPoints.length > 1 && (
          <TextField
            select
            size="small"
            fullWidth
            label="Sopimuksen käyttöpaikka"
            value={contractQuery.data?.meteringPointEan ?? ""}
            onChange={(event) => updateMeteringPoint(event.target.value)}
            sx={{ mb: 1.5, maxWidth: { sm: 360 } }}
          >
            {meteringPoints.map((point) => (
              <MenuItem key={point.ean} value={point.ean}>
                {point.name}
              </MenuItem>
            ))}
          </TextField>
        )}

        {!contractsPending && schedulePriceSlots.length > 0 && settingsPricedCount > 0 && (
          <Alert severity={contractQuery.isError ? "warning" : "info"} sx={{ mb: 1.5 }}>
            {contractQuery.isError
              ? "Sopimustietojen haku epäonnistui. "
              : settingsPricedCount === schedulePriceSlots.length
                ? "Voimassa olevaa sopimusta ei löytynyt. "
                : "Kaikille ajoille ei löytynyt voimassa olevaa sopimusta. "}
            {settingsPricedCount === schedulePriceSlots.length ? "Hinnat" : "Osa hinnoista"} on
            laskettu <Link href="/settings/spotPrices">hinta-asetusten</Link> mukaan.{" "}
            {!contractQuery.isError && (
              <Link href="/settings/meteringPoints">Lisää sopimus</Link>
            )}
          </Alert>
        )}

        <Box
          sx={{
            display: "flex",
            gap: { xs: 1, sm: 2 },
            alignItems: "center",
            justifyContent: "space-between",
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
            <ToggleButton value="15m" sx={{ px: 2 }}>15 min</ToggleButton>
            <ToggleButton value="1h" sx={{ px: 2 }}>Tunti</ToggleButton>
          </ToggleButtonGroup>
          <FormControlLabel
            sx={{ mr: 0 }}
            control={
              <Switch
                checked={nextNightOnly}
                onChange={(event) => {
                  setNextNightOnly(event.target.checked);
                  resetSlots();
                }}
              />
            }
            label="Vain yö 22–07"
          />
        </Box>

        <Box sx={{ display: "flex", flexDirection: "column", gap: 1.5, mb: 2 }}>
          {presetGroups.map((presetGroup) => (
            <Box key={presetGroup.label}>
              <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 0.5 }}>
                {presetGroup.label}
              </Typography>
              <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, minmax(0, 1fr))", gap: 1, maxWidth: { sm: 360 } }}>
                {presetGroup.windows.map(({ hours, slots }) => {
                  const isActive = isCurrentSelection(slots);
                  return (
                    <Button
                      key={hours}
                      variant={isActive ? "contained" : "outlined"}
                      disabled={slots.length === 0}
                      onClick={() => updateSlots(slots.map((slot) => slot.key))}
                      aria-pressed={isActive}
                    >
                      {hours} h
                    </Button>
                  );
                })}
              </Box>
            </Box>
          ))}
        </Box>

        {nextNightOnly && !completeNight && !priceQuery.isLoading && (
          <Alert severity="info" sx={{ mb: 2 }}>
            Kaikkia yön jäljellä olevia hintoja ei ole saatavilla. Halvimmat jaksot näytetään, kun hinnat ovat valmiit.
          </Alert>
        )}

        {selectedDeviceIds.length > 0 && !scheduledSelection && scheduleQuery.isFetching && !slotsTouched && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
            Haetaan laitteiden nykyisiä aikatauluja…
          </Typography>
        )}
        {scheduledSelection === null && !slotsTouched && (
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mb: 1 }}>
            Nykyisiä aikatauluja ei voitu lukea tai tulkita, joten aikoja ei valittu valmiiksi.
          </Typography>
        )}
        {scheduledSelection && scheduledSelection.keys.length > 0 && !slotsTouched && (
          <Alert severity="info" sx={{ mb: 1 }}>
            Valittuna laitteiden nykyiset aikataulut. Muuta valintaa ja korvaa, tai valitse alusta.
            {hiddenScheduledCount > 0 &&
              ` ${hiddenScheduledCount} valituista ajoista on yön 22–07 ulkopuolella, eikä niitä näytetä taulukossa.`}
          </Alert>
        )}
        {scheduledSelection?.differs && (
          <Alert severity="warning" sx={{ mb: 1 }}>
            Laitteiden aikataulut eroavat. Valmiiksi valittuna ovat vain ajat, jolloin kaikki ovat päällä, ja korvaus tekee
            kaikkien aikatauluista samat.
          </Alert>
        )}
        {scheduledSelection?.hasRecurring && (
          <Alert severity="warning" sx={{ mb: 1 }}>
            Laitteella on toistuva aikataulu. Korvaus poistaa sen ja jättää vain valitut kerrat.
          </Alert>
        )}
        {scheduledSelection?.beyondSlots && (
          <Alert severity="warning" sx={{ mb: 1 }}>
            Aikatauluissa on kytkentöjä julkaistujen hintojen jälkeen. Korvaus poistaa ne.
          </Alert>
        )}

        <Box sx={{ display: "flex", alignItems: "center", gap: 1, mb: 1 }}>
          <Typography variant="body2" color="text.secondary" sx={{ mr: "auto" }}>
            Tai napauta rivejä:
          </Typography>
          <Button
            size="small"
            onClick={selectAllFutureSlots}
            disabled={!visibleSlots.length}
          >
            Kaikki
          </Button>
          <Button
            size="small"
            color="inherit"
            onClick={() => updateSlots([])}
            disabled={!selectedSlots.length}
          >
            Tyhjennä
          </Button>
        </Box>

        <TableContainer
          component={Paper}
          variant="outlined"
          sx={{
            maxHeight: { xs: "none", sm: "54vh" },
            overflow: { xs: "visible", sm: "auto" },
          }}
        >
          <Table size="small" stickyHeader aria-label="Sähkön spot-hinnat">
            <TableHead>
              <TableRow>
                <TableCell padding="checkbox" />
                <TableCell>Aika</TableCell>
                <TableCell align="right">Hinta</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {spotRangeQuery.isLoading ||
              (hasPriceHorizon && (priceQuery.isLoading || contractsPending)) ? (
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
                priceRows.flatMap((row, rowIndex) => {
                  const eligibleSlots = row.slots.filter((slot) =>
                    slot.time.isAfter(currentTime),
                  );
                  const checked =
                    eligibleSlots.length > 0 &&
                    eligibleSlots.every((slot) => selectedSlotSet.has(slot.key));
                  const indeterminate =
                    !checked &&
                    eligibleSlots.some((slot) => selectedSlotSet.has(slot.key));
                  const startsDay =
                    rowIndex === 0 || priceRows[rowIndex - 1]!.day !== row.day;
                  const rows: React.ReactNode[] = [];
                  if (startsDay) {
                    rows.push(
                      <TableRow key={`day-${row.day}`}>
                        <TableCell
                          colSpan={3}
                          sx={{
                            py: 0.75,
                            bgcolor: "action.hover",
                            fontWeight: 700,
                            fontSize: "0.8rem",
                            textTransform: "uppercase",
                            letterSpacing: 0.5,
                            color: "text.secondary",
                          }}
                        >
                          {formatDayLabel(row.day, today)}
                        </TableCell>
                      </TableRow>,
                    );
                  }
                  rows.push(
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
                        userSelect: "none",
                        WebkitTapHighlightColor: "transparent",
                        "& .MuiTableCell-root": { py: 1 },
                      }}
                    >
                      <TableCell padding="checkbox">
                        <Checkbox
                          checked={checked}
                          indeterminate={indeterminate}
                          disabled={eligibleSlots.length === 0}
                          onChange={() => toggleRow(row)}
                          onClick={(event) => event.stopPropagation()}
                          inputProps={{
                            "aria-label": `Valitse aikaväli ${formatDayLabel(row.day, today)} ${row.timeLabel}`,
                          }}
                        />
                      </TableCell>
                      <TableCell sx={{ fontVariantNumeric: "tabular-nums", whiteSpace: "nowrap" }}>
                        {row.timeLabel}
                      </TableCell>
                      <TableCell align="right">
                        <Tag color={getTotalPriceColor(row.price)} style={{ marginInlineEnd: 0 }}>
                          {formatPrice(row.price)}
                        </Tag>
                        <Typography
                          variant="caption"
                          color="text.secondary"
                          display="block"
                          sx={{ fontVariantNumeric: "tabular-nums", mt: 0.25 }}
                        >
                          spot {row.spotPrice.toLocaleString("fi-FI", {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2,
                          })}
                        </Typography>
                      </TableCell>
                    </TableRow>,
                  );
                  return rows;
                })
              )}
            </TableBody>
          </Table>
        </TableContainer>
      </Paper>

      {applyResult && !applyResult.success && (
        <Alert severity="warning" sx={{ mb: 2 }}>
          {applyResult.devices.map((device) => (
            <Typography key={device.deviceId} variant="body2">
              {device.deviceName}:{" "}
              {device.status === "restored"
                ? "vanha aikataulu palautettu"
                : device.status === "restore-failed"
                  ? "palautus epäonnistui, tarkista laite"
                  : "ei muutettu"}
            </Typography>
          ))}
        </Alert>
      )}

      <Paper
        elevation={6}
        sx={{
          position: "sticky",
          bottom: { xs: 64, sm: 72 },
          zIndex: 10,
          display: "flex",
          alignItems: "center",
          gap: 1.5,
          px: 2,
          py: 1.25,
          borderRadius: 2,
          border: "1px solid",
          borderColor: "divider",
        }}
      >
        <Box sx={{ minWidth: 0, mr: "auto" }}>
          <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
            {selectedDeviceIds.length === 0
              ? "Ei laitteita"
              : `${selectedDeviceIds.length} ${selectedDeviceIds.length === 1 ? "laite" : "laitetta"}`}
            {" · "}
            {selectedIntervals.length === 0
              ? "ei aikoja"
              : formatDuration(selectedIntervals.length * SLOT_DURATION_MS)}
          </Typography>
          <Typography variant="caption" color="text.secondary" noWrap display="block">
            {selectedAveragePrice === null
              ? "Valitse laitteet ja ajat"
              : `keskihinta ${formatPrice(selectedAveragePrice)}`}
          </Typography>
        </Box>
        <Button
          variant="contained"
          onClick={previewReplacement}
          disabled={!canPreview}
          sx={{ flexShrink: 0 }}
        >
          {previewMutation.isLoading ? "Haetaan..." : "Ajasta"}
        </Button>
      </Paper>

      <Dialog
        open={previewOpen}
        onClose={() => setPreviewOpen(false)}
        fullScreen={isMobile}
        fullWidth
        maxWidth="sm"
        aria-labelledby="schedule-confirm-title"
      >
        <DialogTitle
          id="schedule-confirm-title"
          sx={{ display: "flex", alignItems: "center", gap: 1, pr: 1.5, py: 1.5 }}
        >
          <Box sx={{ mr: "auto" }}>
            Vahvista ajastus
            <Typography variant="body2" color="text.secondary">
              {formatDuration(selectedIntervals.length * SLOT_DURATION_MS)}
              {selectedAveragePrice !== null && ` · keskihinta ${formatPrice(selectedAveragePrice)}`}
            </Typography>
          </Box>
          <IconButton aria-label="Sulje" onClick={() => setPreviewOpen(false)}>
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers sx={{ px: { xs: 2, sm: 3 } }}>
          {preview?.devices.some((device) => !device.canApply) && (
            <Alert severity="error" sx={{ mb: 2 }}>
              Shelly sallii enintään 20 aikataulua laitetta kohden. Valitse
              vähemmän erillisiä jaksoja.
            </Alert>
          )}

          <Typography variant="overline" color="text.secondary" display="block" sx={{ lineHeight: 2 }}>
            Päällä
          </Typography>
          <Box sx={{ mb: 2.5 }}>
            {selectedRuns.map((run, runIndex) => {
              const day = getHelsinkiDay(run.start);
              const startsDay =
                runIndex === 0 || getHelsinkiDay(selectedRuns[runIndex - 1]!.start) !== day;
              const runAverage = averagePrice(run.items)!;
              return (
                <Box key={run.start}>
                  {startsDay && (
                    <Typography
                      variant="caption"
                      color="text.secondary"
                      display="block"
                      sx={{ fontWeight: 700, mt: runIndex === 0 ? 0 : 1, mb: 0.5 }}
                    >
                      {formatDayLabel(day, today)}
                    </Typography>
                  )}
                  <Box
                    sx={{
                      display: "flex",
                      alignItems: "center",
                      gap: 1,
                      py: 0.75,
                      pl: 1.25,
                      pr: 1,
                      mb: 0.5,
                      borderLeft: "4px solid",
                      borderColor: "success.main",
                      borderRadius: 1,
                      bgcolor: "action.hover",
                    }}
                  >
                    <Typography variant="body2" sx={{ fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>
                      {formatTimeRange(run.start, run.end)}
                    </Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ mr: "auto" }}>
                      {formatDuration(run.end - run.start)}
                    </Typography>
                    <Tag color={getTotalPriceColor(runAverage)} style={{ marginInlineEnd: 0 }}>
                      {run.items.length > 1 ? "ka. " : ""}{formatPrice(runAverage)}
                    </Tag>
                  </Box>
                </Box>
              );
            })}
          </Box>

          <Typography variant="overline" color="text.secondary" display="block" sx={{ lineHeight: 2 }}>
            Laitteet
          </Typography>
          <Box sx={{ mb: 2.5 }}>
            {preview?.devices.map((device) => (
              <Box
                key={device.deviceId}
                sx={{
                  display: "flex",
                  alignItems: "center",
                  gap: 1,
                  py: 1,
                  borderBottom: "1px solid",
                  borderColor: "divider",
                  "&:last-of-type": { borderBottom: "none" },
                }}
              >
                <Box sx={{ minWidth: 0, mr: "auto" }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }} noWrap>
                    {device.deviceName}
                  </Typography>
                  {!device.canApply && (
                    <Typography variant="caption" color="error.main" display="block">
                      Yli 20 aikataulua
                    </Typography>
                  )}
                </Box>
                <Box
                  component="span"
                  aria-label={`Poistetaan ${device.existingScheduleCount} nykyistä aikataulua`}
                  sx={{ display: "inline-flex", alignItems: "center", gap: 0.25, color: "text.secondary" }}
                >
                  <DeleteOutlineIcon fontSize="small" color="error" />
                  <Typography variant="body2">{device.existingScheduleCount}</Typography>
                </Box>
                <Box
                  component="span"
                  aria-label={`Luodaan ${device.replacementScheduleCount} uutta aikataulua`}
                  sx={{ display: "inline-flex", alignItems: "center", gap: 0.25 }}
                >
                  <AddCircleOutlineIcon fontSize="small" color="success" />
                  <Typography variant="body2">{device.replacementScheduleCount}</Typography>
                </Box>
              </Box>
            ))}
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
              Nykyiset aikataulut poistetaan ja tilalle luodaan uudet. Jos luonti
              epäonnistuu, aiemmat aikataulut ja releiden tila palautetaan.
            </Typography>
          </Box>

          <Paper variant="outlined" sx={{ px: 1.5, py: 1, borderRadius: 1 }}>
            <FormControlLabel
              sx={{ mr: 0, width: "100%" }}
              control={
                <Switch
                  checked={turnOffImmediately}
                  onChange={(event) => setTurnOffImmediately(event.target.checked)}
                />
              }
              label="Kytke releet heti pois päältä"
            />
            <Typography variant="caption" color="text.secondary" display="block">
              Muuten releiden nykyinen tila säilyy ensimmäiseen kytkentään asti.
            </Typography>
          </Paper>
        </DialogContent>
        <DialogActions
          sx={{
            px: { xs: 2, sm: 3 },
            py: 1.5,
            gap: 1,
            pb: { xs: "max(12px, env(safe-area-inset-bottom))", sm: 1.5 },
            "& > :not(style) ~ :not(style)": { ml: 0 },
          }}
        >
          <Button
            onClick={() => setPreviewOpen(false)}
            color="inherit"
            sx={{ flex: { xs: 1, sm: "none" } }}
          >
            Peruuta
          </Button>
          <Button
            color="warning"
            variant="contained"
            onClick={applyReplacement}
            disabled={
              applyMutation.isLoading ||
              !preview?.devices.every((device) => device.canApply)
            }
            sx={{ flex: { xs: 2, sm: "none" } }}
          >
            {applyMutation.isLoading ? "Korvataan..." : "Korvaa aikataulut"}
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
