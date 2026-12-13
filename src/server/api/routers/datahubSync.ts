import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { createTRPCRouter, protectedProcedure } from "@energyapp/server/api/trpc";
import { assertManager } from "@energyapp/server/api/routers/household";
import { DEFAULT_SCHEDULE } from "@energyapp/server/datahubSchedule";
import { canManageHousehold } from "@energyapp/server/householdRules";
import { env } from "@energyapp/env";

// A household's automatic Datahub fetch (#51): members see the schedule and
// status, OWNER/ADMIN change the schedule.

const zodTime = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Aika muodossa HH:MM");

export const datahubSyncRouter = createTRPCRouter({
  get: protectedProcedure
    .input(z.object({ householdId: z.number() }))
    .query(async ({ input, ctx }) => {
      const membership = await ctx.db.householdMember.findUnique({
        where: { householdId_userId: { householdId: input.householdId, userId: ctx.session.user.id } },
        select: { role: true },
      });
      if (!membership) throw new TRPCError({ code: "NOT_FOUND", message: "Kotitaloutta ei löytynyt" });

      const [row, sources] = await Promise.all([
        ctx.db.householdDatahubSync.findUnique({ where: { householdId: input.householdId } }),
        ctx.db.serviceAccess.findMany({
          where: { householdId: input.householdId, type: "METERING_POINT", availableTo: null },
          select: { accessId: true },
        }),
      ]);
      const points = await ctx.db.meteringPoint.findMany({
        where: { metering_point_ean: { in: sources.map((source) => source.accessId) } },
        select: { datahubAccount: { select: { id: true, name: true, loginRequiredAt: true } } },
      });
      const accounts = new Map<number, { name: string; loginRequiredAt: Date | null }>();
      for (const { datahubAccount } of points) {
        if (datahubAccount) accounts.set(datahubAccount.id, { name: datahubAccount.name, loginRequiredAt: datahubAccount.loginRequiredAt });
      }

      return {
        mode: row?.mode ?? DEFAULT_SCHEDULE.mode,
        intervalHours: row?.intervalHours ?? DEFAULT_SCHEDULE.intervalHours,
        times: row?.times ?? DEFAULT_SCHEDULE.times,
        lastRunAt: row?.lastRunAt ?? null,
        lastSuccessAt: row?.lastSuccessAt ?? null,
        lastError: row?.lastError ?? null,
        meteringPointCount: points.length,
        unlinkedCount: points.filter((point) => !point.datahubAccount).length,
        // Names only: the logger URL is for the instance admin.
        accounts: [...accounts.values()].sort((a, b) => a.name.localeCompare(b.name, "fi")),
        canEdit: canManageHousehold(membership.role),
        // The background job runs only with DATAHUB_SYNC=on.
        enabled: env.DATAHUB_SYNC === "on",
      };
    }),

  set: protectedProcedure
    .input(
      z.object({
        householdId: z.number(),
        mode: z.enum(["OFF", "INTERVAL", "TIMES"]),
        intervalHours: z.number().int().min(1).max(24),
        times: z.array(zodTime).max(12),
      }),
    )
    .mutation(async ({ input: { householdId, ...schedule }, ctx }) => {
      await assertManager(ctx, householdId);
      const times = [...new Set(schedule.times)].sort();
      if (schedule.mode === "TIMES" && times.length === 0) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Lisää vähintään yksi kellonaika" });
      }
      const data = { mode: schedule.mode, intervalHours: schedule.intervalHours, times };
      await ctx.db.householdDatahubSync.upsert({ where: { householdId }, update: data, create: { householdId, ...data } });
      return { success: true };
    }),
});
