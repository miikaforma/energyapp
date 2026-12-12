import { z } from "zod";

import {
  createTRPCRouter,
  protectedProcedure,
} from "@energyapp/server/api/trpc";
import dayjs, { type Dayjs } from "dayjs";
import {
  type IContext,
} from "@energyapp/shared/interfaces";
import { TimePeriod } from "@energyapp/shared/enums";
import { TRPCError } from "@trpc/server";
import { Prisma, ruuvi_measurements } from "@energyapp/generated/client";
import { accountingPointType } from "@energyapp/generated/enums";
import { findSameDayContract, getContractEndDateUpdates } from "@energyapp/utils/contractChain";
import {
  type AccessLevel,
  assertAccess,
  findAccessibleSources,
  getAccessLevel,
} from "@energyapp/server/authz";

export type DatePickerRange = {
  min?: Dayjs;
  max?: Dayjs;
};

const zodDay = z.custom<Dayjs>(
  (val: unknown) => dayjs(val as string).isValid(),
  "Invalid date",
);
const zodTimePeriod = z.nativeEnum(TimePeriod);

const getMeteringPoints = async (ctx: IContext) => {
  const sources = await findAccessibleSources(ctx.db, ctx.session?.user?.id ?? "", "METERING_POINT");

  const now = new Date();
  const meteringPoints = await ctx.db.meteringPoint.findMany({
    where: {
      metering_point_ean: {
        in: sources.map((source) => source.accessId),
      },
    },
    include: {
      _count: { select: { contracts: true } },
      // The contract in force now (contracts don't overlap).
      contracts: {
        where: {
          start_date: { lte: now },
          OR: [{ end_date: null }, { end_date: { gte: now } }],
        },
        orderBy: { start_date: "desc" },
        take: 1,
        select: { id: true, contract_type: true, start_date: true, end_date: true },
      },
    },
  });

  // Keep the access order (by access name).
  const order = new Map(sources.map((source, index) => [source.accessId, index]));
  return meteringPoints
    .map(({ contracts, _count, ...meteringPoint }) => ({
      ...meteringPoint,
      activeContract: contracts[0] ?? null,
      contractCount: _count.contracts,
    }))
    .sort((a, b) => (order.get(a.metering_point_ean) ?? 0) - (order.get(b.metering_point_ean) ?? 0));
};

const getMeteringPoint = async (ctx: IContext, id: string) => {
  const level = await getAccessLevel(ctx.db, ctx.session?.user?.id ?? "", id, "METERING_POINT");
  const meteringPoint = level && await ctx.db.meteringPoint.findUnique({
    where: { metering_point_ean: id },
  });

  if (!meteringPoint) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Metering point not found or you don't have access to it",
    });
  }

  return meteringPoint;
};

// Levels (ADR-0001): reading contracts VIEW, editing contracts CONTROL,
// editing, sharing or deleting the metering point MANAGE.
const checkMeteringPointAccess = async (
  ctx: IContext,
  meteringPointId: string,
  minLevel: AccessLevel = "VIEW",
) => {
  await assertAccess(ctx.db, ctx.session?.user?.id ?? "", meteringPointId, "METERING_POINT", minLevel);
  return { accessId: meteringPointId };
};

/**
 * Recalculates the end dates of a metering point's contracts so that they
 * follow each other without gaps or overlaps (see getContractEndDateUpdates).
 * Also repairs chains broken by earlier versions.
 */
const updateContractEndDates = async (tx: Prisma.TransactionClient, meteringPointEan: string) => {
  const contracts = await tx.contracts.findMany({
    where: { metering_point_ean: meteringPointEan },
    select: { id: true, start_date: true, end_date: true },
  });
  for (const update of getContractEndDateUpdates(contracts)) {
    await tx.contracts.update({
      where: { id: update.id },
      data: { end_date: update.end_date },
    });
  }
};

export const contractRouter = createTRPCRouter({
  getMeteringPoints: protectedProcedure.query(async ({ ctx }) => {
    const meteringPoints = await getMeteringPoints(ctx);
    return meteringPoints;
  }),
  getMeteringPoint: protectedProcedure
    .input(z.object({ id: z.string() }))
    .query(async ({ input, ctx }) => {
      const meteringPoint = await getMeteringPoint(ctx, input.id);
      return meteringPoint;
    }),

  getMeteringPointUserAccesses: protectedProcedure
    .input(z.object({ metering_point_ean: z.string() }))
    .query(async ({ input, ctx }) => {
      await checkMeteringPointAccess(ctx, input.metering_point_ean);

      // Users with a resource grant on the metering point. Household members
      // have access through their role and are not listed.
      const accesses = await ctx.db.resourceGrant.findMany({
        where: { accessId: input.metering_point_ean },
        select: {
          id: true,
          userId: true,
          createdAt: true,
          user: {
            select: {
              name: true,
              email: true,
            },
          },
        },
        orderBy: [
          { user: { email: "asc" } },
          { createdAt: "asc" },
        ],
      });

      return accesses;
    }),

  getMeteringPointAccessUsers: protectedProcedure
    .query(async ({ ctx }) => {
      const users = await ctx.db.user.findMany({
        select: {
          id: true,
          name: true,
          email: true,
        },
        orderBy: [
          { email: "asc" },
          { name: "asc" },
        ],
      });

      return users;
    }),

  getContracts: protectedProcedure
    .input(z.object({ metering_point_ean: z.string() }))
    .query(async ({ input, ctx }) => {
      // Permission check
      await checkMeteringPointAccess(ctx, input.metering_point_ean);
      const contracts = await ctx.db.contracts.findMany({
        where: { metering_point_ean: input.metering_point_ean },
        orderBy: { start_date: "desc" },
      });
      return contracts;
    }),

  // Contracts of a consumption metering point that are valid at some point in
  // [startTime, endTime], with only the fields needed to price a kWh.
  getPricingContracts: protectedProcedure
    .input(z.object({
      startTime: z.string().datetime({ offset: true }),
      endTime: z.string().datetime({ offset: true }),
      meteringPointEan: z.string().optional(),
    }))
    .query(async ({ input, ctx }) => {
      const sources = await findAccessibleSources(ctx.db, ctx.session.user.id, "METERING_POINT");
      const accessible = sources.map((source) => ({
        accessId: source.accessId,
        serviceAccess: { accessName: source.accessName },
      }));
      const consumptionPoints = await ctx.db.meteringPoint.findMany({
        where: {
          metering_point_ean: { in: accessible.map((access) => access.accessId) },
          type: accountingPointType.AG01,
        },
        select: { metering_point_ean: true },
      });
      const consumptionEans = new Set(consumptionPoints.map((point) => point.metering_point_ean));
      const meteringPoints = accessible
        .filter((access) => consumptionEans.has(access.accessId))
        .map((access) => ({
          ean: access.accessId,
          name: access.serviceAccess.accessName ?? access.accessId,
        }));

      const meteringPointEan = meteringPoints.find((point) => point.ean === input.meteringPointEan)?.ean
        ?? meteringPoints[0]?.ean
        ?? null;
      if (!meteringPointEan) {
        return { meteringPoints, meteringPointEan, contracts: [] };
      }

      const contracts = await ctx.db.contracts.findMany({
        where: {
          metering_point_ean: meteringPointEan,
          start_date: { lte: new Date(input.endTime) },
          OR: [{ end_date: null }, { end_date: { gte: new Date(input.startTime) } }],
        },
        orderBy: { start_date: "asc" },
        select: {
          id: true,
          contract_type: true,
          start_date: true,
          end_date: true,
          night_start_hour: true,
          night_end_hour: true,
          day_fee: true,
          night_fee: true,
          margin: true,
          negative_no_tax: true,
          night_start_hour_transfer: true,
          night_end_hour_transfer: true,
          day_fee_transfer: true,
          night_fee_transfer: true,
          tax_fee_transfer: true,
          tax_percentage: true,
        },
      });
      return { meteringPoints, meteringPointEan, contracts };
    }),

  getContract: protectedProcedure
    .input(z.object({ contractId: z.number() }))
    .query(async ({ input, ctx }) => {
      // Find contract to get metering_point_ean for permission check
      const contract = await ctx.db.contracts.findUnique({
        where: { id: input.contractId },
      });
      if (!contract) throw new TRPCError({ code: "NOT_FOUND", message: "Contract not found" });
      await checkMeteringPointAccess(ctx, contract.metering_point_ean);
      return contract;
    }),
    
  // Add or edit a metering point
  upsertMeteringPoint: protectedProcedure
    .input(
      z.object({
        metering_point_ean: z.string(),
        type: z.nativeEnum(accountingPointType),
        street_name: z.string().optional(),
        building_number: z.string().optional(),
        postal_code: z.string().optional(),
        post_office: z.string().optional(),
        start_date: z.string().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      const { metering_point_ean, type, street_name, building_number, postal_code, post_office, start_date } = input;
      const userId = ctx.session.user.id;
      const meteringPointData = {
        type,
        street_name,
        building_number,
        postal_code,
        post_office,
        start_date: start_date ? new Date(start_date) : undefined,
      };

      const source = await ctx.db.serviceAccess.findUnique({
        where: { accessId: metering_point_ean },
        select: { type: true },
      });

      if (source) {
        // Editing an existing metering point needs MANAGE on it.
        if (source.type !== "METERING_POINT") {
          throw new TRPCError({ code: "CONFLICT", message: "Tunniste on jo käytössä" });
        }
        await checkMeteringPointAccess(ctx, metering_point_ean, "MANAGE");

        await ctx.db.$transaction(async (tx) => {
          await tx.serviceAccess.update({
            where: { accessId: metering_point_ean },
            data: { accessName: street_name || metering_point_ean },
          });
          await tx.meteringPoint.upsert({
            where: { metering_point_ean },
            update: meteringPointData,
            create: { metering_point_ean, ...meteringPointData },
          });
        });
        return { success: true };
      }

      // A new metering point goes to a household the user owns or administers.
      const membership = await ctx.db.householdMember.findFirst({
        where: { userId, role: { in: ["OWNER", "ADMIN"] } },
        orderBy: { householdId: "asc" },
        select: { householdId: true },
      });
      if (!membership) {
        throw new TRPCError({
          code: "FORBIDDEN",
          message: "Vain kotitalouden omistaja tai ylläpitäjä voi lisätä käyttöpaikan",
        });
      }

      await ctx.db.$transaction(async (tx) => {
        await tx.serviceAccess.create({
          data: {
            accessId: metering_point_ean,
            accessName: street_name || metering_point_ean,
            type: "METERING_POINT",
            householdId: membership.householdId,
          },
        });
        await tx.meteringPoint.upsert({
          where: { metering_point_ean },
          update: meteringPointData,
          create: { metering_point_ean, ...meteringPointData },
        });
      });
      return { success: true };
    }),

  setMeteringPointUserAccesses: protectedProcedure
    .input(
      z.object({
        metering_point_ean: z.string(),
        userIds: z.array(z.string()),
      }),
    )
    .mutation(async ({ input, ctx }) => {
      await checkMeteringPointAccess(ctx, input.metering_point_ean, "MANAGE");

      const currentUserId = ctx.session.user.id;
      const existingGrants = await ctx.db.resourceGrant.findMany({
        where: { accessId: input.metering_point_ean },
        select: { userId: true },
      });
      const existingUserIds = new Set(existingGrants.map((grant) => grant.userId));

      // Users can't lock themselves out: a grant of the current user stays.
      const targetUserIds = new Set(input.userIds);
      if (existingUserIds.has(currentUserId)) targetUserIds.add(currentUserId);

      const users = await ctx.db.user.findMany({
        where: { id: { in: [...targetUserIds] } },
        select: { id: true },
      });
      if (users.length !== targetUserIds.size) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "Invalid user selection",
        });
      }

      const userIdsToAdd = [...targetUserIds].filter((userId) => !existingUserIds.has(userId));
      const userIdsToRemove = [...existingUserIds].filter((userId) => !targetUserIds.has(userId));

      await ctx.db.$transaction(async (tx) => {
        if (userIdsToRemove.length > 0) {
          await tx.resourceGrant.deleteMany({
            where: {
              accessId: input.metering_point_ean,
              userId: { in: userIdsToRemove },
            },
          });
        }

        // Sharing a metering point gives full access, as before ADR-0001.
        if (userIdsToAdd.length > 0) {
          await tx.resourceGrant.createMany({
            data: userIdsToAdd.map((userId) => ({
              accessId: input.metering_point_ean,
              userId,
              level: "MANAGE" as const,
            })),
          });
        }
      });

      return { success: true };
    }),

  // Add or edit a contract
  upsertContract: protectedProcedure
    .input(
      z.object({
        id: z.number().optional(),
        metering_point_ean: z.string(),
        contract_type: z.number(),
        start_date: z.string(),
        end_date: z.string().optional(),
        night_start_hour: z.number().optional(),
        night_end_hour: z.number().optional(),
        basic_fee: z.number(),
        day_fee: z.number().optional(),
        night_fee: z.number().optional(),
        margin: z.number().optional(),
        negative_no_tax: z.boolean().optional(),
        night_start_hour_transfer: z.number().optional(),
        night_end_hour_transfer: z.number().optional(),
        basic_fee_transfer: z.number(),
        day_fee_transfer: z.number(),
        night_fee_transfer: z.number(),
        tax_fee_transfer: z.number(),
        negative_no_tax_transfer: z.boolean().optional(),
        tax_percentage: z.number().optional(),
      })
    )
    .mutation(async ({ input, ctx }) => {
      // Permission check for metering point
      await checkMeteringPointAccess(ctx, input.metering_point_ean, "CONTROL");

      // End dates are derived from the following contract's start, so the
      // client's end_date is ignored.
      const { id, end_date: _ignoredEndDate, ...fields } = input;
      const startDate = new Date(input.start_date);
      if (Number.isNaN(startDate.valueOf())) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Virheellinen aloituspäivä" });
      }

      await ctx.db.$transaction(async (tx) => {
        const existing = await tx.contracts.findMany({
          where: { metering_point_ean: input.metering_point_ean },
          select: { id: true, start_date: true },
        });

        if (id !== undefined && !existing.some((contract) => contract.id === id)) {
          // The contract must belong to the metering point the user has access to.
          throw new TRPCError({ code: "NOT_FOUND", message: "Sopimusta ei löytynyt" });
        }
        if (findSameDayContract(existing, startDate, id)) {
          throw new TRPCError({
            code: "CONFLICT",
            message: "Käyttöpaikalla on jo sopimus, joka alkaa samana päivänä",
          });
        }

        const data = { ...fields, start_date: startDate };
        if (id !== undefined) {
          await tx.contracts.update({ where: { id }, data });
        } else {
          await tx.contracts.create({ data });
        }

        await updateContractEndDates(tx, input.metering_point_ean);
      });

      return { success: true };
    }),

  // Delete a metering point (and its contracts by cascade). Its data source
  // and grants stay, so the same users can re-create it.
  deleteMeteringPoint: protectedProcedure
    .input(z.object({ metering_point_ean: z.string() }))
    .mutation(async ({ input, ctx }) => {
      // Permission check
      await checkMeteringPointAccess(ctx, input.metering_point_ean, "MANAGE");
      await ctx.db.meteringPoint.delete({
        where: { metering_point_ean: input.metering_point_ean },
      });
      return { success: true };
    }),

  // Delete a contract
  deleteContract: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      // Find contract to get metering_point_ean for permission check
      const contract = await ctx.db.contracts.findUnique({
        where: { id: input.id },
      });
      if (!contract) throw new TRPCError({ code: "NOT_FOUND", message: "Contract not found" });
      await checkMeteringPointAccess(ctx, contract.metering_point_ean, "CONTROL");

      await ctx.db.$transaction(async (tx) => {
        await tx.contracts.delete({ where: { id: input.id } });
        await updateContractEndDates(tx, contract.metering_point_ean);
      });

      return { success: true };
    }),
});
