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

      return sources.map((source) => ({
        accessId: source.accessId,
        type: source.type,
        accessName: source.accessName,
        availableFrom: source.availableFrom,
        availableTo: source.availableTo,
      } as unknown as IUserAccessResponse));
    }),
});
