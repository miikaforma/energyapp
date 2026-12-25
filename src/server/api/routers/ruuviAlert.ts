import { z } from "zod";
import { TRPCError } from "@trpc/server";
import type { PrismaClient } from "@energyapp/generated/client";

import { createTRPCRouter, protectedProcedure } from "@energyapp/server/api/trpc";
import { assertAccess } from "@energyapp/server/authz";
import {
  isLimitMetric,
  LIMIT_METRICS,
  MUTED_FOREVER,
  OFFLINE_MINUTES,
  RUUVI_ALERT_METRICS,
  type RuuviAlertMetric,
} from "@energyapp/shared/ruuviAlerts";

// Each user's own Ruuvi alert rules (#63, #64). Anyone who can see the sensor
// (VIEW) can set rules for it; nobody sees anyone else's rules.

const metricSchema = z.enum(RUUVI_ALERT_METRICS);
const RULE_SELECT = {
  id: true,
  accessId: true,
  metric: true,
  enabled: true,
  lowLimit: true,
  highLimit: true,
  offlineMinutes: true,
  description: true,
  ignoreQuietHours: true,
  mutedUntil: true,
  activeSince: true,
  activeSide: true,
  activeValue: true,
  lastSeenAt: true,
} as const;

const cleared = { activeSince: null, activeSide: null, activeValue: null, lastSeenAt: null };

/** Which measurements the sensor has, from its newest reading in the last week. */
const sensorMetrics = async (db: PrismaClient, accessId: string): Promise<RuuviAlertMetric[]> => {
  const rows = await db.$queryRaw<Array<{ temperature: number | null; humidity: number | null; battery_voltage: number | null; co2: number | null; pm2_5: number | null }>>`
    SELECT temperature, humidity, battery_voltage, co2, pm2_5
    FROM ruuvi_measurements
    WHERE mac = ${accessId} AND "time" > now() - INTERVAL '7 days'
    ORDER BY "time" DESC
    LIMIT 1
  `;
  const latest = rows[0];
  if (!latest) return ["OFFLINE", "BATTERY", "TEMPERATURE", "HUMIDITY"];
  return [
    "OFFLINE",
    ...(latest.battery_voltage !== null ? (["BATTERY"] as const) : []),
    ...(latest.temperature !== null ? (["TEMPERATURE"] as const) : []),
    ...(latest.humidity !== null ? (["HUMIDITY"] as const) : []),
    ...(latest.co2 !== null ? (["CO2"] as const) : []),
    ...(latest.pm2_5 !== null ? (["PM25"] as const) : []),
  ];
};

const saveInput = z.object({
  accessId: z.string().min(1),
  metric: metricSchema,
  enabled: z.boolean(),
  lowLimit: z.number().finite().nullable(),
  highLimit: z.number().finite().nullable(),
  offlineMinutes: z.number().int().nullable(),
  description: z.string().trim().max(200).nullable(),
  ignoreQuietHours: z.boolean(),
});

const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });

/** The stored values for a rule, checked; throws a Finnish message when invalid. */
export const normalizeRule = (input: z.infer<typeof saveInput>) => {
  const description = input.description ? input.description : null;
  if (input.metric === "OFFLINE") {
    const minutes = input.offlineMinutes ?? OFFLINE_MINUTES.default;
    if (minutes < OFFLINE_MINUTES.min || minutes > OFFLINE_MINUTES.max) {
      throw bad("Aikarajan pitää olla 5 minuutista 24 tuntiin.");
    }
    return { lowLimit: null, highLimit: null, offlineMinutes: minutes, description, ignoreQuietHours: input.ignoreQuietHours };
  }
  if (input.metric === "BATTERY") {
    return { lowLimit: null, highLimit: null, offlineMinutes: null, description, ignoreQuietHours: false };
  }
  const { min, max, label } = LIMIT_METRICS[input.metric];
  if (input.lowLimit === null && input.highLimit === null) throw bad("Anna ala- tai yläraja.");
  for (const limit of [input.lowLimit, input.highLimit]) {
    if (limit !== null && (limit < min || limit > max)) throw bad(`${label}: rajan pitää olla välillä ${min}–${max}.`);
  }
  if (input.lowLimit !== null && input.highLimit !== null && input.lowLimit >= input.highLimit) {
    throw bad("Alarajan pitää olla pienempi kuin yläraja.");
  }
  return { lowLimit: input.lowLimit, highLimit: input.highLimit, offlineMinutes: null, description, ignoreQuietHours: input.ignoreQuietHours };
};

export const ruuviAlertRouter = createTRPCRouter({
  /** The user's rules for one sensor, and which measurements it has. */
  forSensor: protectedProcedure
    .input(z.object({ accessId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await assertAccess(ctx.db, userId, input.accessId, "RUUVI", "VIEW");
      const [rules, metrics] = await Promise.all([
        ctx.db.ruuviAlertRule.findMany({ where: { userId, accessId: input.accessId }, select: RULE_SELECT }),
        sensorMetrics(ctx.db, input.accessId),
      ]);
      return { rules, metrics };
    }),

  /** Creates or changes a rule. A change ends an active alert without a push. */
  save: protectedProcedure
    .input(saveInput)
    .mutation(async ({ ctx, input }) => {
      const userId = ctx.session.user.id;
      await assertAccess(ctx.db, userId, input.accessId, "RUUVI", "VIEW");
      const values = { ...normalizeRule(input), enabled: input.enabled };
      return ctx.db.ruuviAlertRule.upsert({
        where: { userId_accessId_metric: { userId, accessId: input.accessId, metric: input.metric } },
        create: { userId, accessId: input.accessId, metric: input.metric, ...values },
        update: { ...values, ...cleared },
        select: RULE_SELECT,
      });
    }),

  mute: protectedProcedure
    .input(z.object({ id: z.number().int(), duration: z.enum(["1h", "8h", "24h", "forever", "off"]) }))
    .mutation(async ({ ctx, input }) => {
      const hours = { "1h": 1, "8h": 8, "24h": 24 } as const;
      const mutedUntil =
        input.duration === "off"
          ? null
          : input.duration === "forever"
            ? MUTED_FOREVER
            : new Date(Date.now() + hours[input.duration] * 3_600_000);
      const { count } = await ctx.db.ruuviAlertRule.updateMany({
        where: { id: input.id, userId: ctx.session.user.id },
        data: { mutedUntil },
      });
      if (count === 0) throw new TRPCError({ code: "NOT_FOUND" });
      return { mutedUntil };
    }),

  remove: protectedProcedure
    .input(z.object({ id: z.number().int() }))
    .mutation(async ({ ctx, input }) => {
      await ctx.db.ruuviAlertRule.deleteMany({ where: { id: input.id, userId: ctx.session.user.id } });
      return { ok: true };
    }),

  /** All of the user's rules, for Asetukset → Ilmoitukset. */
  mine: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const rules = await ctx.db.ruuviAlertRule.findMany({ where: { userId }, select: RULE_SELECT, orderBy: [{ accessId: "asc" }, { metric: "asc" }] });
    const accessIds = [...new Set(rules.map((rule) => rule.accessId))];
    const [sensors, visible] = await Promise.all([
      ctx.db.serviceAccess.findMany({ where: { accessId: { in: accessIds } }, select: { accessId: true, accessName: true } }),
      ctx.db.user_effective_access.findMany({ where: { userId, accessId: { in: accessIds } }, select: { accessId: true } }),
    ]);
    const names = new Map(sensors.map((sensor) => [sensor.accessId, sensor.accessName ?? sensor.accessId]));
    const canSee = new Set(visible.map((row) => row.accessId));
    return rules.map((rule) => ({ ...rule, sensorName: names.get(rule.accessId) ?? rule.accessId, hasAccess: canSee.has(rule.accessId) }));
  }),

  /** The user's active alerts, for the badges (#65). */
  active: protectedProcedure.query(async ({ ctx }) => {
    const userId = ctx.session.user.id;
    const rules = await ctx.db.ruuviAlertRule.findMany({
      where: { userId, enabled: true, activeSince: { not: null } },
      select: RULE_SELECT,
    });
    const visible = await ctx.db.user_effective_access.findMany({
      where: { userId, accessId: { in: [...new Set(rules.map((rule) => rule.accessId))] } },
      select: { accessId: true },
    });
    const canSee = new Set(visible.map((row) => row.accessId));
    return rules
      .filter((rule) => canSee.has(rule.accessId))
      .map((rule) => ({
        id: rule.id,
        accessId: rule.accessId,
        metric: rule.metric,
        side: rule.activeSide,
        since: rule.activeSince!,
        value: rule.activeValue,
        limit: isLimitMetric(rule.metric) ? (rule.activeSide === "low" ? rule.lowLimit : rule.highLimit) : null,
        muted: rule.mutedUntil !== null && rule.mutedUntil > new Date(),
      }));
  }),
});
