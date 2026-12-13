import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from "@energyapp/server/api/trpc";
import { findAccessibleSources } from "@energyapp/server/authz";
import { updateDatahubPoints } from "@energyapp/server/datahubUpdate";
import { TimePeriod } from "@energyapp/shared/enums";
import { type IContext } from "@energyapp/shared/interfaces";
import {
  type fingrid_time_series_data,
  type fingrid_latest_data,
} from "@energyapp/generated/client";
import dayjs, { type Dayjs } from "dayjs";
import { z } from "zod";

const zodDay = z.custom<Dayjs>(
  (val: unknown) => dayjs(val as string).isValid(),
  "Invalid date",
);
const zodTimePeriod = z.nativeEnum(TimePeriod);

export const fingridRouter = createTRPCRouter({
  getLatest: publicProcedure
    .input(z.object({ datasetIds: z.array(z.number()) }))
    .query(async ({ input, ctx }): Promise<fingrid_latest_data[]> => {
      return await ctx.db.fingrid_latest_data.findMany({
        where: {
          dataset_id: {
            in: input.datasetIds,
          },
        },
      });
    }),
  getDataset: publicProcedure
    .input(
      z.object({
        datasetIds: z.array(z.number()),
        startTime: zodDay,
        endTime: zodDay.optional(),
      }),
    )
    .query(async ({ input, ctx }): Promise<fingrid_time_series_data[]> => {
      const whereClause: {
        dataset_id: { in: number[] };
        time: { gte: Date; lte?: Date };
      } = {
        dataset_id: {
          in: input.datasetIds,
        },
        time: {
          gte: dayjs(input.startTime).toDate(),
        },
      };

      if (input.endTime) {
        whereClause.time.lte = dayjs(input.endTime).toDate();
      }

      return await ctx.db.fingrid_time_series_data.findMany({
        orderBy: { time: "asc" },
        where: whereClause,
      });
    }),
  updateDatahub: protectedProcedure
    .input(
      z.object({
        timePeriod: zodTimePeriod,
        startTime: zodDay,
        endTime: zodDay,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      return updateDatahubPoints(ctx.db, await selectedMeteringPoints(ctx), {
        startDate: dayjs(input.startTime),
        endDate: dayjs(input.endTime),
        fetch: true,
      });
    }),
  recalculateWithContract: protectedProcedure
    .input(
      z.object({
        startTime: zodDay,
        endTime: zodDay,
      }),
    )
    .mutation(async ({ input, ctx }) => {
      return updateDatahubPoints(ctx.db, await selectedMeteringPoints(ctx), {
        startDate: dayjs(input.startTime),
        endDate: dayjs(input.endTime),
        fetch: false,
      });
    }),
});

/** The metering points the user can see in the selected household (#50). */
const selectedMeteringPoints = async (ctx: IContext & { session: { user: { id: string } } }) => {
  const sources = await findAccessibleSources(ctx.db, ctx.session.user.id, "METERING_POINT", "VIEW", ctx.selectedHouseholdId);
  return sources.map((source) => ({ ean: source.accessId, name: source.accessName }));
};
