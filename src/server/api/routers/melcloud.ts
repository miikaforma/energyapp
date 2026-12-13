import { z } from "zod";
import { getEnergyReport } from "@energyapp/server/integration/melcloud";
import dayjs, { type Dayjs } from 'dayjs';

import {
  createTRPCRouter,
  protectedProcedure,
  publicProcedure,
} from "@energyapp/server/api/trpc";
import { TRPCError } from "@trpc/server";
import { info } from "console";
import { type IContext, type IUserAccessResponse } from "@energyapp/shared/interfaces";
import { assertAccess, findAccessibleSources } from "@energyapp/server/authz";

const zodDay = z.custom<Dayjs>((val: unknown) => dayjs(val as string).isValid(), 'Invalid date');

async function hasDeviceAccess(ctx: IContext, deviceId: string) {
  if (!ctx.session?.user) {
    throw new TRPCError({
      code: 'UNAUTHORIZED',
      message: 'Not authenticated',
    });
  }

  await assertAccess(ctx.db, ctx.session.user.id, deviceId, 'MELCLOUD');
}

export const melcloudRouter = createTRPCRouter({
  getDevices: protectedProcedure
    .query(async ({ input, ctx }) => {
      const devices = await findAccessibleSources(ctx.db, ctx.session.user.id, 'MELCLOUD', 'VIEW', ctx.selectedHouseholdId);

      return devices.map(device => ({
        accessId: device.accessId,
        accessName: device.accessName,
        availableFrom: device.availableFrom,
        availableTo: device.availableTo,
      } as unknown as IUserAccessResponse));
    }),
  getConsumptions: protectedProcedure
    .input(z.object({ deviceId: z.string(), startTime: zodDay, endTime: zodDay }))
    .query(async ({ input, ctx }) => {
      // Check if the user has access to the device
      await hasDeviceAccess(ctx, input.deviceId);

      info(`Fetching energy report for ${input.deviceId} from ${dayjs(input.startTime).toISOString()} to ${dayjs(input.endTime).toISOString()}`);

      return getEnergyReport(input.deviceId, input.startTime, input.endTime);
    }),

  // getLatest: protectedProcedure.query(({ ctx }) => {
  //   return ctx.db.post.findFirst({
  //     orderBy: { createdAt: "desc" },
  //     where: { createdBy: { id: ctx.session.user.id } },
  //   });
  // }),

  // getSecretMessage: protectedProcedure.query(() => {
  //   return "you can now see this secret message!";
  // }),
});
