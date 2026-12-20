import { z } from "zod";
import { TRPCError } from "@trpc/server";
import { createTRPCRouter, protectedProcedure } from "@energyapp/server/api/trpc";
import { assertAccess, levelsAtLeast, listAccessible } from "@energyapp/server/authz";
import type { PrismaClient } from "@energyapp/generated/client";

// Runs of consumption recorded by ShellyLogger (#55) and the per-device settings
// it reads (#56). A run is a period when a device consumed: relay on and power at
// least the device's threshold; a group runs while any of its devices does.

/** The most runs one query returns; a month of a water heater is ~100. */
export const RUN_LIMIT = 500;

type Db = PrismaClient;

/**
 * The user's own group, if they can see every device in it (the same rule as
 * the group notifications). Throws NOT_FOUND otherwise.
 */
const assertGroupVisible = async (db: Db, userId: string, groupKey: string) => {
  const group = await db.shellyGroup.findFirst({
    where: { userId, groupKey },
    select: { devices: { select: { accessId: true } } },
  });
  const visible = new Set(await listAccessible(db, userId, "SHELLY"));
  if (!group || group.devices.length === 0 || !group.devices.every((device) => visible.has(device.accessId))) {
    throw new TRPCError({ code: "NOT_FOUND", message: "Ryhmää ei löytynyt" });
  }
};

export type ShellyRunRow = {
  id: string;
  startedAt: Date;
  endedAt: Date | null;
  durationMs: number | null;
  energyWh: number | null;
  peakPowerW: number | null;
};

export const shellyRunRouter = createTRPCRouter({
  /** Runs of a device or group that overlap the range, newest first. */
  getRuns: protectedProcedure
    .input(
      z.object({
        target: z.enum(["DEVICE", "GROUP"]),
        id: z.string().min(1),
        from: z.date(),
        to: z.date(),
      }),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      if (input.target === "DEVICE") {
        await assertAccess(ctx.db, userId, input.id, "SHELLY", "VIEW");
      } else {
        await assertGroupVisible(ctx.db, userId, input.id);
      }

      const runs = await ctx.db.shellyRun.findMany({
        where: {
          ...(input.target === "DEVICE" ? { deviceId: input.id } : { groupKey: input.id }),
          startedAt: { lt: input.to },
          OR: [{ endedAt: null }, { endedAt: { gt: input.from } }],
        },
        orderBy: { startedAt: "desc" },
        take: RUN_LIMIT + 1,
      });

      return {
        truncated: runs.length > RUN_LIMIT,
        runs: runs.slice(0, RUN_LIMIT).map<ShellyRunRow>((run) => ({
          id: run.id.toString(),
          startedAt: run.startedAt,
          endedAt: run.endedAt,
          durationMs: run.endedAt ? run.endedAt.getTime() - run.startedAt.getTime() : null,
          energyWh: run.energyWh,
          peakPowerW: run.peakPowerW,
        })),
      };
    }),

  /** A device's settings, and whether the user may change them (household OWNER/ADMIN). */
  getDeviceSettings: protectedProcedure
    .input(z.object({ deviceId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const level = await assertAccess(ctx.db, ctx.session.user.id, input.deviceId, "SHELLY", "VIEW");
      const settings = await ctx.db.shellyDeviceSettings.findUnique({ where: { deviceId: input.deviceId } });
      return {
        powerThresholdW: settings?.powerThresholdW ?? null,
        offlineDelaySeconds: settings?.offlineDelaySeconds ?? null,
        canManage: levelsAtLeast("MANAGE").includes(level),
      };
    }),

  /** Null clears a setting: the logger's default applies again. */
  setDeviceSettings: protectedProcedure
    .input(
      z.object({
        deviceId: z.string().min(1),
        powerThresholdW: z.number().min(0.1).max(10_000).nullable(),
        offlineDelaySeconds: z.number().int().min(60).max(7 * 24 * 3600).nullable(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      await assertAccess(ctx.db, ctx.session.user.id, input.deviceId, "SHELLY", "MANAGE");
      const data = { powerThresholdW: input.powerThresholdW, offlineDelaySeconds: input.offlineDelaySeconds };
      await ctx.db.shellyDeviceSettings.upsert({
        where: { deviceId: input.deviceId },
        update: data,
        create: { deviceId: input.deviceId, ...data },
      });
    }),
});

