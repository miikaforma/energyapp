import { z } from "zod";
import { TRPCError } from "@trpc/server";

import type { PrismaClient } from "@energyapp/generated/client";
import { adminProcedure, createTRPCRouter } from "@energyapp/server/api/trpc";
import { DATA_SOURCES } from "@energyapp/shared/dataSources";

// Instance admin (ADR-0001): manages households, assigns Shelly devices and
// links metering points to Datahub accounts, but sees no household data (only
// names, owners, counts, device IDs and metering point EANs).

const zodName = z.string().trim().min(1).max(100);
const zodEndpoint = z
  .string()
  .trim()
  .url()
  .refine((url) => /^https?:\/\//.test(url), "Osoitteen täytyy alkaa http:// tai https://")
  .transform((url) => url.replace(/\/+$/, ""));

const findUserByEmail = async (db: PrismaClient, email: string) => {
  const user = await db.user.findFirst({
    where: { email: { equals: email.trim(), mode: "insensitive" } },
    select: { id: true },
  });
  if (!user) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: "Käyttäjää ei löydy. Hänen täytyy kirjautua sovellukseen kerran ennen lisäämistä.",
    });
  }
  return user;
};

const assertDatahubNameFree = async (db: PrismaClient, name: string, exceptId?: number) => {
  const existing = await db.datahubAccount.findUnique({ where: { name }, select: { id: true } });
  if (existing && existing.id !== exceptId) {
    throw new TRPCError({ code: "CONFLICT", message: "Samanniminen Datahub-tili on jo olemassa" });
  }
};

export const adminRouter = createTRPCRouter({
  households: adminProcedure.query(async ({ ctx }) => {
    const households = await ctx.db.household.findMany({
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        members: {
          where: { role: "OWNER" },
          select: { user: { select: { email: true, name: true } } },
        },
        _count: { select: { members: true, serviceAccesses: true } },
      },
    });
    return households.map(({ members, _count, ...household }) => ({
      ...household,
      owners: members.map((member) => member.user.email ?? member.user.name ?? "?"),
      memberCount: _count.members,
      sourceCount: _count.serviceAccesses,
    }));
  }),

  createHousehold: adminProcedure
    .input(z.object({ name: zodName, ownerEmail: z.string().trim().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const owner = await findUserByEmail(ctx.db, input.ownerEmail);
      return ctx.db.household.create({
        data: { name: input.name, members: { create: { userId: owner.id, role: "OWNER" } } },
        select: { id: true },
      });
    }),

  /** Makes a user OWNER of a household (adds them if needed). Other owners stay. */
  setOwner: adminProcedure
    .input(z.object({ householdId: z.number(), email: z.string().trim().min(1) }))
    .mutation(async ({ input, ctx }) => {
      const user = await findUserByEmail(ctx.db, input.email);
      await ctx.db.householdMember.upsert({
        where: { householdId_userId: { householdId: input.householdId, userId: user.id } },
        update: { role: "OWNER" },
        create: { householdId: input.householdId, userId: user.id, role: "OWNER" },
      });
      return { success: true };
    }),

  /** The watched data sources and their state, written by the WS process's check (#60). */
  dataSources: adminProcedure.query(async ({ ctx }) => {
    const rows = new Map((await ctx.db.dataSourceStatus.findMany()).map((row) => [row.source, row]));
    return DATA_SOURCES.map((source) => {
      const row = rows.get(source.key);
      return {
        key: source.key,
        label: source.label,
        logger: source.logger,
        rule: source.rule,
        lastDataAt: row?.lastDataAt ?? null,
        staleSince: row?.staleSince ?? null,
        checkedAt: row?.checkedAt ?? null,
      };
    });
  }),

  /** Shellys that have published to the broker but have no data source yet. */
  unassignedShellys: adminProcedure.query(async ({ ctx }) => {
    const known = await ctx.db.serviceAccess.findMany({ where: { type: "SHELLY" }, select: { accessId: true } });
    return ctx.db.shellyDeviceState.findMany({
      where: { deviceId: { notIn: known.map((source) => source.accessId) } },
      orderBy: { lastSeenAt: "desc" },
      select: { deviceId: true, lastSeenAt: true, isOnline: true },
    });
  }),

  assignShelly: adminProcedure
    .input(z.object({ deviceId: z.string(), householdId: z.number(), name: zodName }))
    .mutation(async ({ input, ctx }) => {
      const state = await ctx.db.shellyDeviceState.findUnique({ where: { deviceId: input.deviceId } });
      if (!state) throw new TRPCError({ code: "NOT_FOUND", message: "Laitetta ei löytynyt" });
      if (await ctx.db.serviceAccess.findUnique({ where: { accessId: input.deviceId } })) {
        throw new TRPCError({ code: "CONFLICT", message: "Laite on jo lisätty" });
      }
      await ctx.db.serviceAccess.create({
        data: {
          accessId: input.deviceId,
          accessName: input.name,
          type: "SHELLY",
          householdId: input.householdId,
        },
      });
      return { success: true };
    }),

  // Datahub accounts (#49): one FingridDatahubLogger instance per person's login.
  datahubAccounts: adminProcedure.query(async ({ ctx }) => {
    const accounts = await ctx.db.datahubAccount.findMany({
      orderBy: { name: "asc" },
      select: { id: true, name: true, endpoint: true, loginRequiredAt: true, _count: { select: { meteringPoints: true } } },
    });
    return accounts.map(({ _count, ...account }) => ({ ...account, meteringPointCount: _count.meteringPoints }));
  }),

  createDatahubAccount: adminProcedure
    .input(z.object({ name: zodName, endpoint: zodEndpoint }))
    .mutation(async ({ input, ctx }) => {
      await assertDatahubNameFree(ctx.db, input.name);
      return ctx.db.datahubAccount.create({ data: input, select: { id: true } });
    }),

  updateDatahubAccount: adminProcedure
    .input(z.object({ id: z.number(), name: zodName, endpoint: zodEndpoint }))
    .mutation(async ({ input: { id, ...data }, ctx }) => {
      await assertDatahubNameFree(ctx.db, data.name, id);
      await ctx.db.datahubAccount.update({ where: { id }, data });
      return { success: true };
    }),

  /** Its metering points become unlinked (and are no longer fetched). */
  deleteDatahubAccount: adminProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      await ctx.db.datahubAccount.delete({ where: { id: input.id } });
      return { success: true };
    }),

  /** Every metering point with its household and account, unlinked first. */
  datahubMeteringPoints: adminProcedure.query(async ({ ctx }) => {
    const points = await ctx.db.meteringPoint.findMany({
      select: { metering_point_ean: true, type: true, datahubAccountId: true },
    });
    const sources = await ctx.db.serviceAccess.findMany({
      where: { type: "METERING_POINT", accessId: { in: points.map((point) => point.metering_point_ean) } },
      select: { accessId: true, household: { select: { name: true } } },
    });
    const householdOf = new Map(sources.map((source) => [source.accessId, source.household.name]));
    return points
      .map((point) => ({
        ean: point.metering_point_ean,
        type: point.type,
        householdName: householdOf.get(point.metering_point_ean) ?? null,
        datahubAccountId: point.datahubAccountId,
      }))
      .sort((a, b) =>
        Number(a.datahubAccountId !== null) - Number(b.datahubAccountId !== null) ||
        (a.householdName ?? "").localeCompare(b.householdName ?? "", "fi") ||
        a.ean.localeCompare(b.ean),
      );
  }),

  linkDatahubAccount: adminProcedure
    .input(z.object({ ean: z.string(), datahubAccountId: z.number().nullable() }))
    .mutation(async ({ input, ctx }) => {
      const point = await ctx.db.meteringPoint.findUnique({ where: { metering_point_ean: input.ean }, select: { metering_point_ean: true } });
      if (!point) throw new TRPCError({ code: "NOT_FOUND", message: "Mittapaikkaa ei löytynyt" });
      if (input.datahubAccountId !== null && !(await ctx.db.datahubAccount.findUnique({ where: { id: input.datahubAccountId }, select: { id: true } }))) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Datahub-tiliä ei löytynyt" });
      }
      await ctx.db.meteringPoint.update({
        where: { metering_point_ean: input.ean },
        data: { datahubAccountId: input.datahubAccountId },
      });
      return { success: true };
    }),
});
