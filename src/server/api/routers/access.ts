import {
  createTRPCRouter,
  protectedProcedure,
} from "@energyapp/server/api/trpc";
import { type IUserAccessResponse } from "@energyapp/shared/interfaces";
import { listAllAccessible } from "@energyapp/server/authz";

export const accessRouter = createTRPCRouter({
  getUserAccesses: protectedProcedure
    .query(async ({ input, ctx }) => {
      const accessIds = await listAllAccessible(ctx.db, ctx.session.user.id, ctx.selectedHouseholdId);
      const sources = await ctx.db.serviceAccess.findMany({
        where: { accessId: { in: accessIds } },
        select: {
          accessId: true,
          type: true,
          accessName: true,
          availableFrom: true,
          availableTo: true,
        },
      });

      // Consumption and production pages follow the metering point types (#53).
      const meteringPoints = await ctx.db.meteringPoint.findMany({
        where: { metering_point_ean: { in: sources.filter((source) => source.type === "METERING_POINT").map((source) => source.accessId) } },
        select: { metering_point_ean: true, type: true },
      });
      const pointType = new Map(meteringPoints.map((point) => [point.metering_point_ean, point.type]));

      return sources.map((source) => ({
        accessId: source.accessId,
        type: source.type,
        accessName: source.accessName,
        availableFrom: source.availableFrom,
        availableTo: source.availableTo,
        meteringPointType: pointType.get(source.accessId),
      } as unknown as IUserAccessResponse));
    }),
});
