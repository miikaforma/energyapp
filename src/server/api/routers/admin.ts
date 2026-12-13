import { z } from "zod";
import { TRPCError } from "@trpc/server";

import type { PrismaClient } from "@energyapp/generated/client";
import { adminProcedure, createTRPCRouter } from "@energyapp/server/api/trpc";

// Instance admin (ADR-0001): manages households and assigns Shelly devices,
// but sees no household data (only names, owners and counts).

const zodName = z.string().trim().min(1).max(100);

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
});
