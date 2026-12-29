import { z } from "zod";

import {
  createTRPCRouter,
  protectedProcedure,
  // publicProcedure,
} from "@energyapp/server/api/trpc";
import dayjs, { type Dayjs } from "dayjs";
import {
  type ShellyConsumption,
  type ShellyConsumptionResponse,
  type ShellyConsumptionSummary,
  type IContext,
} from "@energyapp/shared/interfaces";
import { ShellyViewType, TimePeriod } from "@energyapp/shared/enums";
import { TRPCError } from "@trpc/server";
import {
  Prisma,
  shellyNotificationEventType,
  type shelly_historical_data,
} from "@energyapp/generated/client";
import { env } from "@energyapp/env";
import axios from "axios";
import { parseCustomData } from "@energyapp/utils/dbHelpers";
import { getShellyAddressInfo } from "@energyapp/utils/shellyAddress";
import { type AccessLevel, assertAccess, findAccessibleSources } from "@energyapp/server/authz";
import {
  buildShellyScheduleJobs,
  makeShellyScheduleOneShot,
  type ShellyScheduleJob,
} from "@energyapp/server/integration/shellySchedule";

export type DatePickerRange = {
  min?: Dayjs;
  max?: Dayjs;
};

// const tz = "Europe/Helsinki";

const zodDay = z.custom<Dayjs>(
  (val: unknown) => dayjs(val as string).isValid(),
  "Invalid date",
);
const zodTimePeriod = z.nativeEnum(TimePeriod);
const zodShellyViewType = z.nativeEnum(ShellyViewType);
const zodShellyNotificationEventType = z.nativeEnum(shellyNotificationEventType);

const groupNotificationEventTypes = [
  shellyNotificationEventType.GROUP_POWER_STARTED,
  shellyNotificationEventType.GROUP_POWER_STOPPED,
] as const;

const deviceNotificationEventTypes = [
  shellyNotificationEventType.DEVICE_OFFLINE,
  shellyNotificationEventType.DEVICE_ONLINE,
  shellyNotificationEventType.DEVICE_POWER_STARTED,
  shellyNotificationEventType.DEVICE_POWER_STOPPED,
] as const;

const timeStringSchema = z
  .string()
  .regex(/^([01]\d|2[0-3]):([0-5]\d)$/, "Invalid time");

const mapIntervalToSQL = (interval: TimePeriod): string => {
  switch (interval) {
    case TimePeriod.PT1H:
      return "1 hour";
    case TimePeriod.PT15M:
      return "15 minutes";
    case TimePeriod.P1D:
      return "1 day";
    case TimePeriod.P1M:
      return "1 month";
    case TimePeriod.P1Y:
      return "1 year";
    default:
      throw new Error(`Unsupported interval: ${interval as string}`);
  }
};

/**
 * The consumption and average measurements of the devices per period. The
 * 15-minute view reads the minute rows; the others read the hourly
 * aggregates (#59) and group them into Helsinki hours, days, months or years,
 * so a year is ~9,000 rows per device instead of ~525,000. For a group the
 * devices' consumption is summed and their measurements averaged.
 */
const getAggregatedDataV3 = (
  ctx: IContext,
  startTime: Date,
  endTime: Date,
  interval: TimePeriod,
  deviceIds: string[],
  viewType?: ShellyViewType,
  groupKey?: string,
): Promise<ShellyConsumption[]> => {
  const bucket = Prisma.raw(`INTERVAL '${mapIntervalToSQL(interval)}'`);
  const devices = Prisma.join(deviceIds);
  const isGroup = viewType === ShellyViewType.GROUP && !!groupKey;
  // A group is one series: no device_id in the grouping.
  const byDevice = isGroup ? Prisma.empty : Prisma.sql`device_id, `;
  const groupBy = isGroup ? Prisma.sql`GROUP BY rounded_time` : Prisma.sql`GROUP BY device_id, rounded_time`;
  const deviceColumn = isGroup ? Prisma.sql`${groupKey} AS device_id` : Prisma.sql`c.device_id`;
  const join = isGroup
    ? Prisma.sql`m.rounded_time = c.rounded_time`
    : Prisma.sql`m.device_id = c.device_id AND m.rounded_time = c.rounded_time`;

  const sources =
    interval === TimePeriod.PT15M
      ? Prisma.sql`
          avg_measurements AS (
              SELECT ${byDevice}
                  time_bucket(${bucket}, time) AS rounded_time,
                  ROUND(AVG(apower)::NUMERIC, 1) AS avg_apower,
                  ROUND(AVG(voltage)::NUMERIC, 1) AS avg_voltage,
                  ROUND(AVG(current)::NUMERIC, 1) AS avg_current,
                  ROUND(AVG(freq)::NUMERIC, 1) AS avg_freq,
                  ROUND(AVG(temperature_c)::NUMERIC, 1) AS avg_temp_c,
                  ROUND(AVG(temperature_f)::NUMERIC, 1) AS avg_temp_f
              FROM shelly_historical_data
              WHERE time >= ${startTime} AND time <= ${endTime} AND device_id IN (${devices})
              ${groupBy}
          ),
          consumption_data AS (
              SELECT ${byDevice}
                  time_bucket(${bucket}, time) AS rounded_time,
                  SUM(energy_mw) AS energy_mw
              FROM shelly_historical_consumption_data
              WHERE time >= ${startTime} AND time <= ${endTime} AND device_id IN (${devices})
              ${groupBy}
          )`
      : Prisma.sql`
          avg_measurements AS (
              SELECT ${byDevice}
                  time_bucket(${bucket}, bucket, 'Europe/Helsinki') AS rounded_time,
                  ROUND((SUM(avg_apower * samples) / NULLIF(SUM(samples), 0))::NUMERIC, 1) AS avg_apower,
                  ROUND((SUM(avg_voltage * samples) / NULLIF(SUM(samples), 0))::NUMERIC, 1) AS avg_voltage,
                  ROUND((SUM(avg_current * samples) / NULLIF(SUM(samples), 0))::NUMERIC, 1) AS avg_current,
                  ROUND((SUM(avg_freq * samples) / NULLIF(SUM(samples), 0))::NUMERIC, 1) AS avg_freq,
                  ROUND((SUM(avg_temperature_c * samples) / NULLIF(SUM(samples), 0))::NUMERIC, 1) AS avg_temp_c,
                  ROUND((SUM(avg_temperature_f * samples) / NULLIF(SUM(samples), 0))::NUMERIC, 1) AS avg_temp_f
              FROM shelly_data_pt1h
              WHERE bucket >= ${startTime} AND bucket <= ${endTime} AND device_id IN (${devices})
              ${groupBy}
          ),
          consumption_data AS (
              SELECT ${byDevice}
                  time_bucket(${bucket}, bucket, 'Europe/Helsinki') AS rounded_time,
                  SUM(energy_mw) AS energy_mw
              FROM shelly_consumption_pt1h
              WHERE bucket >= ${startTime} AND bucket <= ${endTime} AND device_id IN (${devices})
              ${groupBy}
          )`;

  return ctx.db.$queryRaw<ShellyConsumption[]>`
    WITH ${sources}
    SELECT
        c.rounded_time AS time,
        ${deviceColumn},
        c.energy_mw AS consumption,
        m.avg_apower,
        m.avg_temp_c AS avg_temperature_c,
        m.avg_temp_f AS avg_temperature_f,
        m.avg_voltage,
        m.avg_current,
        m.avg_freq
    FROM consumption_data c
    LEFT JOIN avg_measurements m ON ${join}
    ORDER BY 1 DESC, 2 ASC;
  `;
};

const getDevices = async (ctx: IContext, minLevel: AccessLevel = "VIEW") => {
  const devices = await findAccessibleSources(ctx.db, ctx.session?.user?.id ?? "", "SHELLY", minLevel, ctx.selectedHouseholdId);
  return devices.map((device) => ({
    accessId: device.accessId,
    serviceAccess: { accessName: device.accessName, customData: device.customData },
  }));
};

const checkDeviceAccess = async (ctx: IContext, deviceId: string, minLevel: AccessLevel = "VIEW") => {
  await assertAccess(ctx.db, ctx.session?.user?.id ?? "", deviceId, "SHELLY", minLevel);
  return { accessId: deviceId };
};

/** Drops the devices of a group that the user can no longer access. */
const onlyAccessibleDevices = async <T extends { accessId: string }>(ctx: IContext, devices: T[]) => {
  const accessible = new Set((await getDevices(ctx)).map((device) => device.accessId));
  return devices.filter((device) => accessible.has(device.accessId));
};

const checkGroupAccess = async (ctx: IContext, groupKey: string) => {
  const group = await ctx.db.shellyGroup.findUnique({
    where: { groupKey_userId: { groupKey: groupKey, userId: ctx.session?.user?.id ?? "" } },
    select: { groupKey: true },
  });
  if (!group) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You don't have access to this group",
    });
  }
  return group;
};

const timeToString = (value: Date | null | undefined) => {
  if (!value) {
    return null;
  }

  return value.toISOString().slice(11, 16);
};

const timeStringToDate = (value: string | null | undefined) => {
  if (!value) {
    return null;
  }

  return new Date(`1970-01-01T${value}:00.000Z`);
};

type NotificationPreferenceRow = {
  event_type: string;
  enabled: boolean;
  power_threshold_w: number | null;
  offline_delay_seconds: number | null;
  cooldown_seconds: number | null;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string | null;
  quiet_hours_end: string | null;
  timezone_id: string | null;
};

type ShellyScheduleSnapshot = {
  deviceId: string;
  deviceName: string;
  deviceModel: string | null;
  firmwareVersion: string | null;
  ipAddress: string;
  switchId: number;
  switchWasOn: boolean;
  jobs: ShellyScheduleJob[];
};

const scheduleInputSchema = z.object({
  deviceIds: z.array(z.string()).min(1).max(20),
  selectedSlots: z.array(z.string().datetime()).min(1).max(672),
  turnOffImmediately: z.boolean().optional(),
});

/** host or host:port for Shelly RPC: the range extender address, else the private IPv4 address. */
const getPrivateShellyIpAddress = (customData: unknown) => {
  const info = getShellyAddressInfo(customData);
  if (info.address) return info.address;

  throw new TRPCError({
    code: "PRECONDITION_FAILED",
    message: info.behindAccessPoint
      ? "Laite on toisen Shellyn tukiaseman takana, eikä sille ole välitettyä porttia. Kytke kantaman laajennin päälle tukiasemana toimivasta Shellystä."
      : "Laitteelle ei ole tallennettu yksityistä IPv4-osoitetta.",
  });
};

const getShellyRpcErrorDetail = (value: unknown) => {
  if (typeof value === "string") return value.slice(0, 180);
  if (!value || typeof value !== "object") return "";

  const record = value as Record<string, unknown>;
  for (const key of ["message", "error", "code"]) {
    const detail = record[key];
    if (typeof detail === "string") return detail.slice(0, 180);
    if (detail && typeof detail === "object") {
      const nested = detail as Record<string, unknown>;
      if (typeof nested.message === "string") return nested.message.slice(0, 180);
      if (typeof nested.code === "string") return nested.code.slice(0, 180);
    }
  }

  return "";
};

const shellyRpc = async <T>(
  ipAddress: string,
  method: string,
  params?: Record<string, unknown>,
): Promise<T> => {
  try {
    const url = `http://${ipAddress}/rpc/${method}`;
    const requestParams = params
      ? Object.fromEntries(
        Object.entries(params).map(([key, value]) => [
          key,
          typeof value === "object" ? JSON.stringify(value) : value,
        ]),
      )
      : undefined;

    const response = await axios.get<T>(
      url,
      {
        params: requestParams,
        paramsSerializer: {
          encode: encodeURIComponent,
        },
        timeout: 5000,
        maxRedirects: 0,
        proxy: false,
      },
    );

    if (response.data && typeof response.data === "object" && "error" in response.data) {
      const detail = getShellyRpcErrorDetail(response.data);
      throw new Error(`${method} rejected the request${detail ? `: ${detail}` : "."}`);
    }

    return response.data;
  } catch (error) {
    let message: string;
    if (axios.isAxiosError(error)) {
      if (error.response) {
        const detail = getShellyRpcErrorDetail(error.response.data);
        message = `${method} returned HTTP ${error.response.status}${detail ? `: ${detail}` : "."}`;
      } else if (error.code === "ECONNABORTED") {
        message = `${method} timed out while contacting the Shelly.`;
      } else if (error.code === "ECONNREFUSED") {
        message = `${method} connection was refused by the Shelly.`;
      } else if (error.code === "EHOSTUNREACH" || error.code === "ENETUNREACH") {
        message = `${method} could not reach the Shelly on the network.`;
      } else {
        message = `${method} request failed${error.code ? ` (${error.code})` : "."}`;
      }
    } else {
      message = error instanceof Error ? error.message : `${method} request failed.`;
    }
    throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message });
  }
};

const listShellySchedules = async (ipAddress: string) => {
  const response = await shellyRpc<unknown>(ipAddress, "Schedule.List");
  const parsed = z
    .object({
      jobs: z.array(
        z.object({
          id: z.number(),
          enable: z.boolean(),
          timespec: z.string(),
          calls: z.array(
            z.object({
              method: z.string(),
              params: z.record(z.string(), z.unknown()),
            }),
          ),
        }),
      ),
    })
    .safeParse(response);

  if (!parsed.success) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Shelly returned an unexpected schedule list.",
    });
  }

  return parsed.data.jobs.sort((left, right) => left.id - right.id);
};

const getShellySwitchId = async (ipAddress: string) => {
  const status = await shellyRpc<Record<string, unknown>>(
    ipAddress,
    "Shelly.GetStatus",
  );
  const switches = Object.entries(status).flatMap(([key, value]) => {
    const match = /^switch:(\d+)$/.exec(key);
    if (!match || !value || typeof value !== "object" || !("output" in value)) {
      return [];
    }
    const output = (value as { output?: unknown }).output;
    const timerStartedAt = (value as { timer_started_at?: unknown }).timer_started_at;
    const timerDuration = (value as { timer_duration?: unknown }).timer_duration;
    const timerEnd =
      typeof timerStartedAt === "number" && Number.isFinite(timerStartedAt) &&
      typeof timerDuration === "number" && Number.isFinite(timerDuration) && timerDuration > 0
        ? (timerStartedAt + timerDuration) * 1000
        : null;
    return typeof output === "boolean"
      ? [{ id: Number(match[1]), output, timerEnd }]
      : [];
  });

  if (switches.length !== 1) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        "Each selected Shelly must expose exactly one switch component with a readable state.",
    });
  }

  return switches[0]!;
};

const getShellyDeviceInfo = async (ipAddress: string) => {
  const response = await shellyRpc<unknown>(ipAddress, "Shelly.GetDeviceInfo");
  const parsed = z
    .object({
      model: z.string().optional(),
      ver: z.string().optional(),
      fw_id: z.string().optional(),
    })
    .passthrough()
    .safeParse(response);

  return parsed.success
    ? {
      model: parsed.data.model ?? null,
      firmwareVersion: parsed.data.ver ?? parsed.data.fw_id ?? null,
    }
    : { model: null, firmwareVersion: null };
};

const getAuthorizedShellyDevices = async (
  ctx: IContext,
  deviceIds: string[],
  minLevel: AccessLevel = "VIEW",
) => {
  const devices = await getDevices(ctx, minLevel);
  const byId = new Map(devices.map((device) => [device.accessId, device]));
  const selectedDevices = [...new Set(deviceIds)].map((deviceId) => {
    const device = byId.get(deviceId);
    if (!device) {
      throw new TRPCError({
        code: "FORBIDDEN",
        message: "You don't have access to one or more selected Shelly devices.",
      });
    }
    return device;
  });

  if (selectedDevices.length !== deviceIds.length) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "Duplicate Shelly devices are not allowed.",
    });
  }

  return selectedDevices;
};

const getShellyScheduleSnapshot = async (
  device: Awaited<ReturnType<typeof getDevices>>[number],
): Promise<ShellyScheduleSnapshot> => {
  const ipAddress = getPrivateShellyIpAddress(device.serviceAccess.customData);
  const [jobs, switchComponent, deviceInfo] = await Promise.all([
    listShellySchedules(ipAddress),
    getShellySwitchId(ipAddress),
    getShellyDeviceInfo(ipAddress),
  ]);

  return {
    deviceId: device.accessId,
    deviceName: device.serviceAccess.accessName ?? device.accessId,
    deviceModel: deviceInfo.model,
    firmwareVersion: deviceInfo.firmwareVersion,
    ipAddress,
    switchId: switchComponent.id,
    switchWasOn: switchComponent.output,
    jobs,
  };
};

const updateShellySchedule = async (
  ipAddress: string,
  job: ShellyScheduleJob,
) => {
  await shellyRpc(ipAddress, "Schedule.Update", {
    id: job.id,
    enable: job.enable,
    timespec: job.timespec,
    calls: job.calls,
  });
};

const createShellySchedule = async (
  ipAddress: string,
  job: ShellyScheduleJob,
) => {
  const response = await shellyRpc<unknown>(ipAddress, "Schedule.Create", {
    enable: false,
    timespec: job.timespec,
    calls: job.calls,
  });
  const parsed = z
    .object({ id: z.number().int().nonnegative() })
    .safeParse(response);
  if (!parsed.success) {
    throw new TRPCError({
      code: "INTERNAL_SERVER_ERROR",
      message: "Schedule.Create returned no schedule ID.",
    });
  }
  return parsed.data.id;
};

const getScheduleSignature = (job: ShellyScheduleJob) =>
  `${job.enable}:${job.timespec}:${JSON.stringify(job.calls)}`;

const verifyShellySchedules = async (
  ipAddress: string,
  expectedJobs: ShellyScheduleJob[],
) => {
  const actualJobs = await listShellySchedules(ipAddress);
  const expected = expectedJobs.map(getScheduleSignature).sort();
  const actual = actualJobs.map(getScheduleSignature).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error("Shelly schedule verification failed.");
  }
};

const replaceShellySchedules = async (
  snapshot: ShellyScheduleSnapshot,
  plannedJobs: ShellyScheduleJob[],
  turnOffImmediately: boolean,
) => {
  await shellyRpc(snapshot.ipAddress, "Schedule.DeleteAll");
  if (turnOffImmediately) {
    await shellyRpc(snapshot.ipAddress, "Switch.Set", {
      id: snapshot.switchId,
      on: false,
    });
  }

  const createdJobs: ShellyScheduleJob[] = [];
  for (const plannedJob of plannedJobs) {
    const id = await createShellySchedule(snapshot.ipAddress, plannedJob);
    const oneShotJob = makeShellyScheduleOneShot(plannedJob, id);
    await updateShellySchedule(snapshot.ipAddress, oneShotJob);
    createdJobs.push(oneShotJob);
  }

  await verifyShellySchedules(snapshot.ipAddress, createdJobs);
};

const restoreShellySchedules = async (snapshot: ShellyScheduleSnapshot) => {
  await shellyRpc(snapshot.ipAddress, "Schedule.DeleteAll");
  const restoredIds = new Map<number, number>();
  for (const job of snapshot.jobs) {
    restoredIds.set(job.id, await createShellySchedule(snapshot.ipAddress, job));
  }
  const restoredJobs = snapshot.jobs.map((job) => ({
    ...job,
    id: restoredIds.get(job.id)!,
    calls: job.calls.map((call) => {
      if (
        call.method !== "Schedule.Update" ||
        typeof call.params.id !== "number"
      ) {
        return call;
      }
      return {
        ...call,
        params: {
          ...call.params,
          id: restoredIds.get(call.params.id) ?? call.params.id,
        },
      };
    }),
  }));
  for (const job of restoredJobs) {
    await updateShellySchedule(snapshot.ipAddress, job);
  }
  await verifyShellySchedules(snapshot.ipAddress, restoredJobs);
  await shellyRpc(snapshot.ipAddress, "Switch.Set", {
    id: snapshot.switchId,
    on: snapshot.switchWasOn,
  });
  const restoredSwitch = await getShellySwitchId(snapshot.ipAddress);
  if (restoredSwitch.output !== snapshot.switchWasOn) {
    throw new Error("Shelly relay-state restoration failed.");
  }
};

export const shellyRouter = createTRPCRouter({
  getDevices: protectedProcedure.query(async ({ ctx }) => {
    const devices = await getDevices(ctx);
    return devices;
  }),
  getDevicesWithInfo: protectedProcedure
    .input(
      z.object({
        deviceIds: z.array(z.string()).optional(),
      })
    )
    .query(async ({ input, ctx }) => {
      const devices = await getDevices(ctx);

      // If deviceIds were provided, filter the devices
      const filteredDevices = input.deviceIds
        ? devices.filter((device) => input.deviceIds?.includes(device.accessId))
        : devices;

      if (filteredDevices.length === 0) {
        return [];
      }

      const latestData = await ctx.db.$queryRaw<shelly_historical_data[]>`
        SELECT DISTINCT ON (sd.device_id) sd.*
        FROM shelly_historical_data sd
        WHERE sd.device_id IN (${Prisma.join(
        filteredDevices.map((device) => device.accessId),
      )})
        ORDER BY sd.device_id, sd."time" DESC
      `;

      const latestByDeviceId = new Map(
        latestData.map((data) => [data.device_id, data]),
      );
      const names = new Map(devices.map((device) => [device.accessId, device.serviceAccess.accessName ?? device.accessId]));
      const devicesWithLatestData = filteredDevices.map((device) => {
        const latest = latestByDeviceId.get(device.accessId);
        const address = getShellyAddressInfo(device.serviceAccess.customData);
        return {
          ...device,
          latestData: latest ? latest : null,
          rangeExtenderName: address.viaDeviceId ? (names.get(address.viaDeviceId) ?? address.viaDeviceId) : null,
          behindAccessPoint: address.behindAccessPoint,
        };
      });

      return devicesWithLatestData;
    }),
  getScheduleDevices: protectedProcedure.query(async ({ ctx }) => {
    const devices = await getDevices(ctx, "CONTROL");
    const names = new Map(devices.map((device) => [device.accessId, device.serviceAccess.accessName ?? device.accessId]));
    return devices.map((device) => {
      const address = getShellyAddressInfo(device.serviceAccess.customData);
      return {
        accessId: device.accessId,
        accessName: device.serviceAccess.accessName ?? device.accessId,
        hasIpAddress: address.address !== null,
        behindAccessPoint: address.behindAccessPoint,
        rangeExtenderName: address.viaDeviceId ? (names.get(address.viaDeviceId) ?? address.viaDeviceId) : null,
      };
    });
  }),
  getScheduleHidden: protectedProcedure.query(async ({ ctx }) => {
    const rows = await ctx.db.shellyScheduleHidden.findMany({
      where: { userId: ctx.session.user.id },
      select: { itemType: true, itemKey: true },
    });
    return {
      deviceIds: rows.filter((row) => row.itemType === "DEVICE").map((row) => row.itemKey),
      groupKeys: rows.filter((row) => row.itemType === "GROUP").map((row) => row.itemKey),
    };
  }),
  setScheduleHidden: protectedProcedure
    .input(z.object({
      itemType: z.enum(["DEVICE", "GROUP"]),
      itemKey: z.string().min(1).max(200),
      hidden: z.boolean(),
    }))
    .mutation(async ({ input, ctx }) => {
      const userId = ctx.session.user.id;
      const id = { userId, itemType: input.itemType, itemKey: input.itemKey };
      if (input.hidden) {
        await ctx.db.shellyScheduleHidden.upsert({
          where: { userId_itemType_itemKey: id },
          create: id,
          update: {},
        });
      } else {
        await ctx.db.shellyScheduleHidden.deleteMany({ where: id });
      }
    }),
  getCurrentSchedules: protectedProcedure
    .input(z.object({ deviceIds: z.array(z.string()).min(1).max(20) }))
    .query(async ({ input, ctx }) => {
      const devices = await getAuthorizedShellyDevices(ctx, input.deviceIds);
      return Promise.all(
        devices.map(async (device) => {
          const deviceName = device.serviceAccess.accessName ?? device.accessId;
          try {
            const ipAddress = getPrivateShellyIpAddress(device.serviceAccess.customData);
            const [jobs, switchComponent] = await Promise.all([
              listShellySchedules(ipAddress),
              getShellySwitchId(ipAddress),
            ]);
            return {
              deviceId: device.accessId,
              deviceName,
              jobs,
              switchId: switchComponent.id,
              switchOn: switchComponent.output,
              timerEnd: switchComponent.timerEnd,
              error: null,
            };
          } catch (error) {
            return {
              deviceId: device.accessId,
              deviceName,
              jobs: [],
              switchId: null,
              switchOn: null,
              timerEnd: null,
              error: error instanceof Error ? error.message : "Shelly-aikatauluja ei voitu hakea.",
            };
          }
        }),
      );
    }),
  previewScheduleReplacement: protectedProcedure
    .input(scheduleInputSchema)
    .mutation(async ({ input, ctx }) => {
      const devices = await getAuthorizedShellyDevices(ctx, input.deviceIds, "CONTROL");
      const snapshots = await Promise.all(
        devices.map((device) => getShellyScheduleSnapshot(device)),
      );

      const previews = snapshots.map((snapshot) => {
        const plan = buildShellyScheduleJobs(
          input.selectedSlots,
          snapshot.switchId,
        );
        if (plan.jobs.length > 20) {
          throw new TRPCError({
            code: "PRECONDITION_FAILED",
            message: `${snapshot.deviceName} would exceed Shelly's 20-schedule limit. Select fewer separate time blocks.`,
          });
        }

        return {
          deviceId: snapshot.deviceId,
          deviceName: snapshot.deviceName,
          existingScheduleCount: snapshot.jobs.length,
          replacementScheduleCount: plan.jobs.length,
          canApply: plan.jobs.length <= 20,
          events: plan.events.map(({ time, switchOn }) => ({ time, switchOn })),
        };
      });

      return { devices: previews };
    }),
  applyScheduleReplacement: protectedProcedure
    .input(scheduleInputSchema)
    .mutation(async ({ input, ctx }) => {
      const devices = await getAuthorizedShellyDevices(ctx, input.deviceIds, "CONTROL");
      const snapshots = await Promise.all(
        devices.map((device) => getShellyScheduleSnapshot(device)),
      );
      const plansByDevice = new Map(
        snapshots.map((snapshot) => {
          const plan = buildShellyScheduleJobs(
            input.selectedSlots,
            snapshot.switchId,
          );
          if (plan.jobs.length > 20) {
            throw new TRPCError({
              code: "PRECONDITION_FAILED",
              message: `${snapshot.deviceName} would exceed Shelly's 20-schedule limit. Select fewer separate time blocks.`,
            });
          }
          return [snapshot.deviceId, plan] as const;
        }),
      );
      const touched: ShellyScheduleSnapshot[] = [];
      let failedDeviceName = "Shelly";
      try {
        for (const snapshot of snapshots) {
          failedDeviceName = snapshot.deviceName;
          touched.push(snapshot);
          const plan = plansByDevice.get(snapshot.deviceId)!;
          await replaceShellySchedules(
            snapshot,
            plan.jobs,
            input.turnOffImmediately ?? false,
          );
        }

        return {
          success: true,
          devices: snapshots.map((snapshot) => ({
            deviceId: snapshot.deviceId,
            deviceName: snapshot.deviceName,
            status: "applied" as const,
          })),
        };
      } catch (error) {
        const results: Array<{
          deviceId: string;
          deviceName: string;
          status: "restored" | "restore-failed" | "not-changed";
        }> = snapshots.map((snapshot) => ({
          deviceId: snapshot.deviceId,
          deviceName: snapshot.deviceName,
          status: touched.includes(snapshot) ? "restore-failed" : "not-changed",
        }));

        for (const snapshot of [...touched].reverse()) {
          const result = results.find(
            (item) => item.deviceId === snapshot.deviceId,
          );
          try {
            await restoreShellySchedules(snapshot);
            if (result) result.status = "restored";
          } catch {
            if (result) result.status = "restore-failed";
          }
        }

        return {
          success: false,
          message:
            `${failedDeviceName}: ${error instanceof Error ? error.message : "Schedule replacement failed."}`,
          devices: results,
        };
      }
    }),
  getGroups: protectedProcedure.query(async ({ ctx }) => {
    const allGroups = await ctx.db.shellyGroup.findMany({
      where: {
        userId: ctx.session?.user?.id ?? "",
      },
      include: {
        devices: {
          select: {
            id: true,
            accessId: true,
            accessName: true
          },
        },
      },
    });

    const groups = await Promise.all(
      allGroups.map(async (group) => ({ ...group, devices: await onlyAccessibleDevices(ctx, group.devices) })),
    );
    return groups;
  }),
  getGroup: protectedProcedure.input(
    z.object({
      groupKey: z.string(),
    }),
  ).query(async ({ input, ctx }) => {
    const group = await ctx.db.shellyGroup.findUnique({
      where: { groupKey_userId: { groupKey: input.groupKey, userId: ctx.session?.user?.id ?? "" } },
      include: {
        devices: {
          select: {
            id: true,
            accessId: true,
            accessName: true
          },
        },
      },
    });

    if (!group) return group;
    return { ...group, devices: await onlyAccessibleDevices(ctx, group.devices) };
  }),
  getGroupNotificationPreferences: protectedProcedure
    .input(
      z.object({
        groupKey: z.string(),
      }),
    )
    .query(async ({ input, ctx }) => {
      await checkGroupAccess(ctx, input.groupKey);

      const userId = ctx.session?.user?.id ?? "";
      const eventTypes = groupNotificationEventTypes.map(
        (eventType) =>
          Prisma.sql`${eventType}::shelly_notification_event_type`,
      );
      const existingPreferences = await ctx.db.$queryRaw<
        NotificationPreferenceRow[]
      >`
        SELECT
          event_type::text,
          enabled,
          power_threshold_w,
          offline_delay_seconds,
          cooldown_seconds,
          quiet_hours_enabled,
          TO_CHAR(quiet_hours_start, 'HH24:MI') AS quiet_hours_start,
          TO_CHAR(quiet_hours_end, 'HH24:MI') AS quiet_hours_end,
          timezone_id
        FROM user_shelly_notification_preference
        WHERE user_id = ${userId}
          AND scope_type = 'GROUP'::shelly_notification_scope_type
          AND group_key = ${input.groupKey}
          AND event_type IN (${Prisma.join(eventTypes)})
      `;

      return groupNotificationEventTypes.map((eventType) => {
        const preference = existingPreferences.find(
          (item) => item.event_type === eventType,
        );

        return {
          eventType,
          enabled: preference?.enabled ?? false,
          powerThresholdW: preference?.power_threshold_w ?? null,
          cooldownSeconds: preference?.cooldown_seconds ?? null,
          quietHoursEnabled: preference?.quiet_hours_enabled ?? false,
          quietHoursStart: preference?.quiet_hours_start ?? null,
          quietHoursEnd: preference?.quiet_hours_end ?? null,
          timezoneId: preference?.timezone_id ?? null,
        };
      });
    }),
  getDeviceNotificationPreferences: protectedProcedure
    .input(
      z.object({
        deviceId: z.string(),
      }),
    )
    .query(async ({ input, ctx }) => {
      await checkDeviceAccess(ctx, input.deviceId);

      const userId = ctx.session?.user?.id ?? "";
      const eventTypes = deviceNotificationEventTypes.map(
        (eventType) =>
          Prisma.sql`${eventType}::shelly_notification_event_type`,
      );
      const existingPreferences = await ctx.db.$queryRaw<
        NotificationPreferenceRow[]
      >`
        SELECT
          event_type::text,
          enabled,
          power_threshold_w,
          offline_delay_seconds,
          cooldown_seconds,
          quiet_hours_enabled,
          TO_CHAR(quiet_hours_start, 'HH24:MI') AS quiet_hours_start,
          TO_CHAR(quiet_hours_end, 'HH24:MI') AS quiet_hours_end,
          timezone_id
        FROM user_shelly_notification_preference
        WHERE user_id = ${userId}
          AND scope_type = 'DEVICE'::shelly_notification_scope_type
          AND device_id = ${input.deviceId}
          AND event_type IN (${Prisma.join(eventTypes)})
      `;

      return deviceNotificationEventTypes.map((eventType) => {
        const preference = existingPreferences.find(
          (item) => item.event_type === eventType,
        );

        return {
          eventType,
          enabled: preference?.enabled ?? false,
          powerThresholdW: preference?.power_threshold_w ?? null,
          offlineDelaySeconds: preference?.offline_delay_seconds ?? null,
          cooldownSeconds: preference?.cooldown_seconds ?? null,
          quietHoursEnabled: preference?.quiet_hours_enabled ?? false,
          quietHoursStart: preference?.quiet_hours_start ?? null,
          quietHoursEnd: preference?.quiet_hours_end ?? null,
          timezoneId: preference?.timezone_id ?? null,
        };
      });
    }),
  get: protectedProcedure
    .input(
      z.object({
        timePeriod: zodTimePeriod,
        startTime: zodDay,
        endTime: zodDay,
        viewType: zodShellyViewType.optional(),
        id: z.string().optional(),
      }),
    )
    .query(async ({ input, ctx }) => {
      const startTime = dayjs(input.startTime).toDate();
      const endTime = dayjs(input.endTime).toDate();

      const devices = await getDevices(ctx);
      let deviceIds = devices.map((device) => device.accessId);
      let title = "";

      if (input.viewType === ShellyViewType.DEVICE) {
        if (!input.id) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Device ID is required for device view type",
          });
        }
        const device = devices.find((device) => device.accessId === input.id);
        if (!device) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Device not found",
          });
        }

        deviceIds = [device.accessId];
        title = device.serviceAccess.accessName ?? device.accessId;
      }

      if (input.viewType === ShellyViewType.GROUP) {
        if (!input.id) {
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Group ID is required for group view type",
          });
        }

        const group = await ctx.db.shellyGroup.findUnique({
          where: { groupKey_userId: { groupKey: decodeURIComponent(input.id), userId: ctx.session?.user?.id ?? "" } },
          include: {
            devices: {
              select: {
                id: true,
                accessId: true,
                accessName: true,
              },
            },
          },
        });

        if (!group) {
          throw new TRPCError({
            code: "NOT_FOUND",
            message: "Group not found",
          });
        }

        deviceIds = (await onlyAccessibleDevices(ctx, group.devices)).map((device) => device.accessId);
        title = group.name ?? "Unknown group";
      }

      return getAggregatedDataV3(
        ctx,
        startTime,
        endTime,
        input.timePeriod,
        deviceIds,
        input.viewType,
        input.viewType === ShellyViewType.GROUP && input.id
          ? decodeURIComponent(input.id)
          : "",
      ).then((data) => {
        return consumptionsToResponse(title, input.timePeriod, data, devices);
      });
    }),
  getRange: protectedProcedure
    .input(z.object({ timePeriod: zodTimePeriod }))
    .query(({ input, ctx }) => {
      return getRange(ctx, input.timePeriod);
    }),

  upsertGroup: protectedProcedure
    .input(
      z.object({
        groupKey: z.string().optional(), // Optional for creation, required for update
        groupName: z.string(),
        deviceAccessIds: z.array(z.string()),
      })
    )
    .mutation(async ({ input, ctx }) => {
      for (const accessId of new Set(input.deviceAccessIds)) {
        await checkDeviceAccess(ctx, accessId);
      }

      // Check if group exists
      const existingGroup = await ctx.db.shellyGroup.findUnique({
        where: { groupKey_userId: { groupKey: input.groupKey ?? "", userId: ctx.session?.user?.id ?? "" } },
      });

      console.log("Upsert group input:", input, "Existing group:", existingGroup);

      if (existingGroup) {
        // Update existing group
        await ctx.db.shellyGroup.update({
          where: {
            groupKey_userId: {
              groupKey: existingGroup.groupKey,
              userId: ctx.session?.user?.id ?? "",
            },
          },
          data: {
            name: input.groupName,
            devices: {
              set: input.deviceAccessIds.map((accessId) => ({
                accessId,
              })),
            },
          },
        });
      } else {
        // Create new group
        await ctx.db.shellyGroup.create({
          data: {
            groupKey: generateGroupKey(), // Generate a new groupKey if not provided
            name: input.groupName,
            userId: ctx.session?.user?.id ?? "",
            devices: {
              connect: input.deviceAccessIds.map((accessId) => ({
                accessId,
              })),
            },
          },
        });
      }

      return { success: true };
    }),
  upsertGroupNotificationPreferences: protectedProcedure
    .input(
      z.object({
        groupKey: z.string(),
        preferences: z
          .array(
            z.object({
              eventType: zodShellyNotificationEventType,
              enabled: z.boolean(),
              powerThresholdW: z.number().nullable(),
              cooldownSeconds: z.number().int().nullable(),
              quietHoursEnabled: z.boolean(),
              quietHoursStart: timeStringSchema.nullable(),
              quietHoursEnd: timeStringSchema.nullable(),
              timezoneId: z.string().nullable(),
            }),
          )
          .min(1),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      await checkGroupAccess(ctx, input.groupKey);

      const userId = ctx.session?.user?.id ?? "";
      const updatedAt = new Date();

      await ctx.db.$transaction(
        input.preferences.map((preference) => {
          if (
            !groupNotificationEventTypes.some(
              (eventType) => eventType === preference.eventType,
            )
          ) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Unsupported group notification event type",
            });
          }

          return ctx.db.$executeRaw`
            INSERT INTO user_shelly_notification_preference (
              user_id,
              scope_type,
              device_id,
              group_key,
              event_type,
              enabled,
              power_threshold_w,
              offline_delay_seconds,
              cooldown_seconds,
              quiet_hours_enabled,
              quiet_hours_start,
              quiet_hours_end,
              timezone_id,
              updated_at
            )
            VALUES (
              ${userId},
              'GROUP'::shelly_notification_scope_type,
              NULL,
              ${input.groupKey},
              ${preference.eventType}::shelly_notification_event_type,
              ${preference.enabled},
              ${preference.powerThresholdW},
              NULL,
              ${preference.cooldownSeconds},
              ${preference.quietHoursEnabled},
              ${preference.quietHoursEnabled ? preference.quietHoursStart : null}::time,
              ${preference.quietHoursEnabled ? preference.quietHoursEnd : null}::time,
              ${preference.timezoneId},
              ${updatedAt}
            )
            ON CONFLICT (
              user_id,
              scope_type,
              COALESCE(device_id, ''),
              COALESCE(group_key, ''),
              event_type
            )
            DO UPDATE SET
              enabled = EXCLUDED.enabled,
              power_threshold_w = EXCLUDED.power_threshold_w,
              offline_delay_seconds = EXCLUDED.offline_delay_seconds,
              cooldown_seconds = EXCLUDED.cooldown_seconds,
              quiet_hours_enabled = EXCLUDED.quiet_hours_enabled,
              quiet_hours_start = EXCLUDED.quiet_hours_start,
              quiet_hours_end = EXCLUDED.quiet_hours_end,
              timezone_id = EXCLUDED.timezone_id,
              updated_at = EXCLUDED.updated_at
          `;
        }),
      );

      return { success: true };
    }),
  upsertDeviceNotificationPreferences: protectedProcedure
    .input(
      z.object({
        deviceId: z.string(),
        preferences: z
          .array(
            z.object({
              eventType: zodShellyNotificationEventType,
              enabled: z.boolean(),
              powerThresholdW: z.number().nullable(),
              offlineDelaySeconds: z.number().int().nullable(),
              cooldownSeconds: z.number().int().nullable(),
              quietHoursEnabled: z.boolean(),
              quietHoursStart: timeStringSchema.nullable(),
              quietHoursEnd: timeStringSchema.nullable(),
              timezoneId: z.string().nullable(),
            }),
          )
          .min(1),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      await checkDeviceAccess(ctx, input.deviceId, "CONTROL");

      const userId = ctx.session?.user?.id ?? "";
      const updatedAt = new Date();

      await ctx.db.$transaction(
        input.preferences.map((preference) => {
          if (
            !deviceNotificationEventTypes.some(
              (eventType) => eventType === preference.eventType,
            )
          ) {
            throw new TRPCError({
              code: "BAD_REQUEST",
              message: "Unsupported device notification event type",
            });
          }

          return ctx.db.$executeRaw`
            INSERT INTO user_shelly_notification_preference (
              user_id,
              scope_type,
              device_id,
              group_key,
              event_type,
              enabled,
              power_threshold_w,
              offline_delay_seconds,
              cooldown_seconds,
              quiet_hours_enabled,
              quiet_hours_start,
              quiet_hours_end,
              timezone_id,
              updated_at
            )
            VALUES (
              ${userId},
              'DEVICE'::shelly_notification_scope_type,
              ${input.deviceId},
              NULL,
              ${preference.eventType}::shelly_notification_event_type,
              ${preference.enabled},
              ${preference.powerThresholdW},
              ${preference.offlineDelaySeconds},
              ${preference.cooldownSeconds},
              ${preference.quietHoursEnabled},
              ${preference.quietHoursEnabled ? preference.quietHoursStart : null}::time,
              ${preference.quietHoursEnabled ? preference.quietHoursEnd : null}::time,
              ${preference.timezoneId},
              ${updatedAt}
            )
            ON CONFLICT (
              user_id,
              scope_type,
              COALESCE(device_id, ''),
              COALESCE(group_key, ''),
              event_type
            )
            DO UPDATE SET
              enabled = EXCLUDED.enabled,
              power_threshold_w = EXCLUDED.power_threshold_w,
              offline_delay_seconds = EXCLUDED.offline_delay_seconds,
              cooldown_seconds = EXCLUDED.cooldown_seconds,
              quiet_hours_enabled = EXCLUDED.quiet_hours_enabled,
              quiet_hours_start = EXCLUDED.quiet_hours_start,
              quiet_hours_end = EXCLUDED.quiet_hours_end,
              timezone_id = EXCLUDED.timezone_id,
              updated_at = EXCLUDED.updated_at
          `;
        }),
      );

      return { success: true };
    }),

  deleteGroup: protectedProcedure
    .input(z.object({ groupKey: z.string() }))
    .mutation(async ({ input, ctx }) => {
      await ctx.db.shellyGroup.delete({
        where: { groupKey_userId: { groupKey: input.groupKey, userId: ctx.session?.user?.id ?? "" } },
      });
      return { success: true };
    }),

  uploadImage: protectedProcedure
    .input(
      z.object({
        accessKey: z.string(),
        viewType: zodShellyViewType,
        image: z.string(), // base64 or file URL
      })
    )
    .mutation(async ({ input, ctx }) => {
      // Permission check
      switch (input.viewType) {
        case ShellyViewType.DEVICE:
          // The image is shared, like the device's name
          await checkDeviceAccess(ctx, input.accessKey, "MANAGE");
          break;
        case ShellyViewType.GROUP:
          await checkGroupAccess(ctx, input.accessKey);
          break;
        default:
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Invalid view type",
          });
      }

      // Upload image to Cloudinary with Basic Auth, overwrite previous image
      const cloudinaryUrl = `https://api.cloudinary.com/v1_1/${env.CLOUDINARY_CLOUD_NAME}/image/upload`;
      const uploadPreset = env.CLOUDINARY_UPLOAD_PRESET;
      const formData = new FormData();
      formData.append("file", input.image);
      formData.append("upload_preset", uploadPreset);
      // Set public_id to organize images in folders
      formData.append("public_id", `shelly/${input.viewType}/${input.accessKey}`);

      // Basic Auth credentials from env
      const apiKey = env.CLOUDINARY_API_KEY;
      const apiSecret = env.CLOUDINARY_API_SECRET;
      const basicAuth = Buffer.from(`${apiKey}:${apiSecret}`).toString("base64");

      const response = await axios.post(cloudinaryUrl, formData, {
        headers: {
          "Content-Type": "multipart/form-data",
          Authorization: `Basic ${basicAuth}`,
        },
      });
      const imageUrl = response.data.secure_url;

      switch (input.viewType) {
        case ShellyViewType.DEVICE:
          // Update serviceAccess.customData for the device while preserving other customData properties
          const prev = await ctx.db.serviceAccess.findUnique({
            where: { accessId: input.accessKey },
            select: { customData: true },
          });
          await ctx.db.serviceAccess.update({
            where: { accessId: input.accessKey },
            data: {
              customData: {
                ...parseCustomData(prev?.customData),
                picture: imageUrl,
              },
            },
          });
          break;
        case ShellyViewType.GROUP:
          // Update shellyGroup.picture for the group
          await ctx.db.shellyGroup.update({
            where: {
              groupKey_userId: {
                groupKey: input.accessKey,
                userId: ctx.session?.user?.id ?? ""
              }
            },
            data: {
              picture: imageUrl,
            },
          });
          break;
        default:
          throw new TRPCError({
            code: "BAD_REQUEST",
            message: "Invalid view type",
          });
      }

      return { success: true, imageUrl };
    }),
});

const getRange = async (
  ctx: IContext,
  timePeriod: TimePeriod,
): Promise<DatePickerRange> => {
  const minMaxTime = await ctx.db.shelly_historical_data.aggregate({
    _min: {
      time: true,
    },
    _max: {
      time: true,
    },
  });

  let minDate = dayjs(minMaxTime._min.time);
  let maxDate = dayjs(minMaxTime._max.time);

  switch (timePeriod) {
    case TimePeriod.PT15M:
    case TimePeriod.PT1H:
      // No change needed for hourly range
      break;
    case TimePeriod.P1D:
      // Adjust minDate and maxDate to the start and end of the day
      minDate = minDate.startOf("day");
      maxDate = maxDate.endOf("day");
      break;
    case TimePeriod.P1M:
      // Adjust minDate and maxDate to the start and end of the month
      minDate = minDate.startOf("month");
      maxDate = maxDate.endOf("month");
      break;
    case TimePeriod.P1Y:
      // Adjust minDate and maxDate to the start and end of the year
      minDate = minDate.startOf("year");
      maxDate = maxDate.endOf("year");
      break;
    default:
      return Promise.reject("Not implemented");
  }

  return {
    min: minDate,
    max: maxDate,
  };
};

const consumptionsToResponse = (
  title: string,
  timePeriod: TimePeriod,
  consumptions: ShellyConsumption[],
  devices: { accessId: string; serviceAccess: { accessName: string | null } }[],
): ShellyConsumptionResponse => {
  if (!consumptions.length) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "No data found for the given time period",
    });
  }

  // Populate device names
  consumptions.forEach((consumption) => {
    const device = devices.find((d) => d.accessId === consumption.device_id);
    consumption.device_name = device?.serviceAccess.accessName ?? consumption.device_id;
  });

  const summary = {
    total: consumptions.reduce((prev, curr) => {
      return prev + curr.consumption;
    }, 0),
    highest: consumptions.reduce((prev, curr) => {
      return prev.consumption > curr.consumption ? prev : curr;
    }),
    lowest: consumptions.reduce((prev, curr) => {
      return prev.consumption < curr.consumption ? prev : curr;
    }),
  } as ShellyConsumptionSummary;

  return {
    title: title,
    timePeriod,
    summary,
    consumptions,
  };
};
function generateGroupKey(): string {
  // Generate a unique group key, e.g., using a UUID or a similar approach
  return `group_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
}
