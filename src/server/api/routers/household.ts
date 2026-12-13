import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { createTRPCRouter, protectedProcedure } from "@energyapp/server/api/trpc";
import { env } from "@energyapp/env";
import { type IContext } from "@energyapp/shared/interfaces";
import { assertSourceAccess } from "@energyapp/server/authz";
import {
  canAssignRole,
  canManageHousehold,
  canRemoveMember,
  removesLastOwner,
} from "@energyapp/server/householdRules";

// Households, members, data sources and resource grants (ADR-0001, #42).

const zodRole = z.enum(["OWNER", "ADMIN", "MEMBER", "VIEWER"]);
const zodLevel = z.enum(["VIEW", "CONTROL", "MANAGE"]);
const zodName = z.string().trim().min(1).max(100);
const zodEmail = z.string().trim().min(1);

const userIdOf = (ctx: IContext) => ctx.session?.user?.id ?? "";

const getRole = async (ctx: IContext, householdId: number) =>
  (await ctx.db.householdMember.findUnique({
    where: { householdId_userId: { householdId, userId: userIdOf(ctx) } },
    select: { role: true },
  }))?.role ?? null;

export const assertManager = async (ctx: IContext, householdId: number) => {
  const role = await getRole(ctx, householdId);
  if (!canManageHousehold(role)) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Vain kotitalouden omistaja tai ylläpitäjä voi tehdä tämän" });
  }
  return role;
};

const findUserByEmail = async (ctx: IContext, email: string) => {
  const user = await ctx.db.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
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

const ownerCount = (ctx: IContext, householdId: number) =>
  ctx.db.householdMember.count({ where: { householdId, role: "OWNER" } });

export const canCreateHousehold = (isInstanceAdmin: boolean) =>
  isInstanceAdmin || (env.HOUSEHOLD_CREATION ?? "ADMIN_ONLY") === "ANY_USER";

export const householdRouter = createTRPCRouter({
  /** What the signed-in user may do outside any household. */
  me: protectedProcedure.query(({ ctx }) => ({
    isInstanceAdmin: ctx.isInstanceAdmin,
    canCreateHousehold: canCreateHousehold(ctx.isInstanceAdmin),
  })),

  /** The households data pages can show, and the selected one (ADR-0001). */
  selection: protectedProcedure.query(async ({ ctx }) => {
    const selectedId = ctx.selectedHouseholdId ?? ctx.selectableHouseholds[0]?.id ?? null;
    // Role in the selected household; null when the user only has grants there.
    const membership = selectedId == null ? null : await ctx.db.householdMember.findUnique({
      where: { householdId_userId: { householdId: selectedId, userId: userIdOf(ctx) } },
      select: { role: true },
    });
    return {
      households: ctx.selectableHouseholds,
      selectedId,
      role: membership?.role ?? null,
      isInstanceAdmin: ctx.isInstanceAdmin,
    };
  }),

  /** Households the user is a member of or has access to a data source in. */
  list: protectedProcedure.query(async ({ ctx }) => {
    const userId = userIdOf(ctx);
    const [memberships, accesses] = await Promise.all([
      ctx.db.householdMember.findMany({ where: { userId }, select: { householdId: true, role: true } }),
      ctx.db.user_effective_access.findMany({ where: { userId }, select: { householdId: true } }),
    ]);
    const roleById = new Map(memberships.map((m) => [m.householdId, m.role]));
    const ids = [...new Set([...roleById.keys(), ...accesses.map((a) => a.householdId)])];
    const households = await ctx.db.household.findMany({
      where: { id: { in: ids } },
      orderBy: { name: "asc" },
      select: { id: true, name: true, _count: { select: { members: true, serviceAccesses: true } } },
    });
    return households.map(({ _count, ...household }) => ({
      ...household,
      role: roleById.get(household.id) ?? null,
      memberCount: _count.members,
      sourceCount: _count.serviceAccesses,
    }));
  }),

  /** A household with its members and the data sources the user can access in it. */
  get: protectedProcedure
    .input(z.object({ id: z.number() }))
    .query(async ({ input, ctx }) => {
      const userId = userIdOf(ctx);
      const role = await getRole(ctx, input.id);
      const accesses = await ctx.db.user_effective_access.findMany({
        where: { userId, householdId: input.id },
        select: { accessId: true, level: true },
      });
      if (!role && accesses.length === 0) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Kotitaloutta ei löytynyt" });
      }

      const household = await ctx.db.household.findUniqueOrThrow({
        where: { id: input.id },
        select: { id: true, name: true },
      });
      const members = role
        ? await ctx.db.householdMember.findMany({
          where: { householdId: input.id },
          select: { userId: true, role: true, user: { select: { name: true, email: true } } },
          orderBy: [{ role: "asc" }, { user: { email: "asc" } }],
        })
        : [];

      const levelById = new Map(accesses.map((a) => [a.accessId, a.level]));
      const sources = await ctx.db.serviceAccess.findMany({
        where: { accessId: { in: [...levelById.keys()] } },
        orderBy: [{ type: "asc" }, { accessName: "asc" }],
        select: {
          accessId: true,
          accessName: true,
          type: true,
          restricted: true,
          availableTo: true,
          resourceGrants: {
            select: { userId: true, level: true, user: { select: { name: true, email: true } } },
            orderBy: { user: { email: "asc" } },
          },
        },
      });

      return {
        ...household,
        role,
        members,
        sources: sources.map(({ resourceGrants, ...source }) => {
          const level = levelById.get(source.accessId)!;
          return {
            ...source,
            level,
            // Grants are shown to those who can change them.
            grants: level === "MANAGE" ? resourceGrants : [],
          };
        }),
      };
    }),

  create: protectedProcedure
    .input(z.object({ name: zodName }))
    .mutation(async ({ input, ctx }) => {
      if (!canCreateHousehold(ctx.isInstanceAdmin)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Vain ylläpitäjä voi luoda kotitalouksia" });
      }
      return ctx.db.household.create({
        data: { name: input.name, members: { create: { userId: userIdOf(ctx), role: "OWNER" } } },
        select: { id: true },
      });
    }),

  rename: protectedProcedure
    .input(z.object({ id: z.number(), name: zodName }))
    .mutation(async ({ input, ctx }) => {
      await assertManager(ctx, input.id);
      await ctx.db.household.update({ where: { id: input.id }, data: { name: input.name } });
      return { success: true };
    }),

  delete: protectedProcedure
    .input(z.object({ id: z.number() }))
    .mutation(async ({ input, ctx }) => {
      if ((await getRole(ctx, input.id)) !== "OWNER") {
        throw new TRPCError({ code: "FORBIDDEN", message: "Vain omistaja voi poistaa kotitalouden" });
      }
      if ((await ctx.db.serviceAccess.count({ where: { householdId: input.id } })) > 0) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "Siirrä kotitalouden tietolähteet ensin toiseen kotitalouteen",
        });
      }
      await ctx.db.household.delete({ where: { id: input.id } });
      return { success: true };
    }),

  addMember: protectedProcedure
    .input(z.object({ id: z.number(), email: zodEmail, role: zodRole }))
    .mutation(async ({ input, ctx }) => {
      const actor = await getRole(ctx, input.id);
      if (!canAssignRole(actor, null, input.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Sinulla ei ole oikeutta lisätä jäsentä tällä roolilla" });
      }
      const user = await findUserByEmail(ctx, input.email);
      const existing = await ctx.db.householdMember.findUnique({
        where: { householdId_userId: { householdId: input.id, userId: user.id } },
      });
      if (existing) {
        throw new TRPCError({ code: "CONFLICT", message: "Käyttäjä on jo kotitalouden jäsen" });
      }
      await ctx.db.householdMember.create({ data: { householdId: input.id, userId: user.id, role: input.role } });
      return { success: true };
    }),

  setMemberRole: protectedProcedure
    .input(z.object({ id: z.number(), userId: z.string(), role: zodRole }))
    .mutation(async ({ input, ctx }) => {
      const actor = await getRole(ctx, input.id);
      const member = await ctx.db.householdMember.findUnique({
        where: { householdId_userId: { householdId: input.id, userId: input.userId } },
      });
      if (!member) throw new TRPCError({ code: "NOT_FOUND", message: "Jäsentä ei löytynyt" });
      if (!canAssignRole(actor, member.role, input.role)) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Sinulla ei ole oikeutta muuttaa tätä roolia" });
      }
      if (removesLastOwner(await ownerCount(ctx, input.id), member.role, input.role)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Kotitaloudella täytyy olla vähintään yksi omistaja" });
      }
      await ctx.db.householdMember.update({ where: { id: member.id }, data: { role: input.role } });
      return { success: true };
    }),

  removeMember: protectedProcedure
    .input(z.object({ id: z.number(), userId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      const actor = await getRole(ctx, input.id);
      const member = await ctx.db.householdMember.findUnique({
        where: { householdId_userId: { householdId: input.id, userId: input.userId } },
      });
      if (!member) throw new TRPCError({ code: "NOT_FOUND", message: "Jäsentä ei löytynyt" });
      if (!canRemoveMember(actor, member.role, input.userId === userIdOf(ctx))) {
        throw new TRPCError({ code: "FORBIDDEN", message: "Sinulla ei ole oikeutta poistaa tätä jäsentä" });
      }
      if (removesLastOwner(await ownerCount(ctx, input.id), member.role, null)) {
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Kotitaloudella täytyy olla vähintään yksi omistaja" });
      }
      await ctx.db.householdMember.delete({ where: { id: member.id } });
      return { success: true };
    }),

  renameSource: protectedProcedure
    .input(z.object({ accessId: z.string(), name: zodName }))
    .mutation(async ({ input, ctx }) => {
      await assertSourceAccess(ctx.db, userIdOf(ctx), input.accessId, "MANAGE");
      await ctx.db.serviceAccess.update({ where: { accessId: input.accessId }, data: { accessName: input.name } });
      return { success: true };
    }),

  setRestricted: protectedProcedure
    .input(z.object({ accessId: z.string(), restricted: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      await assertSourceAccess(ctx.db, userIdOf(ctx), input.accessId, "MANAGE");
      await ctx.db.serviceAccess.update({ where: { accessId: input.accessId }, data: { restricted: input.restricted } });
      return { success: true };
    }),

  /** Removing sets availableTo: collectors stop, history stays readable. */
  setSourceActive: protectedProcedure
    .input(z.object({ accessId: z.string(), active: z.boolean() }))
    .mutation(async ({ input, ctx }) => {
      await assertSourceAccess(ctx.db, userIdOf(ctx), input.accessId, "MANAGE");
      await ctx.db.serviceAccess.update({
        where: { accessId: input.accessId },
        data: { availableTo: input.active ? null : new Date() },
      });
      return { success: true };
    }),

  setGrant: protectedProcedure
    .input(z.object({ accessId: z.string(), email: zodEmail, level: zodLevel }))
    .mutation(async ({ input, ctx }) => {
      await assertSourceAccess(ctx.db, userIdOf(ctx), input.accessId, "MANAGE");
      const user = await findUserByEmail(ctx, input.email);
      await ctx.db.resourceGrant.upsert({
        where: { accessId_userId: { accessId: input.accessId, userId: user.id } },
        update: { level: input.level },
        create: { accessId: input.accessId, userId: user.id, level: input.level },
      });
      return { success: true };
    }),

  removeGrant: protectedProcedure
    .input(z.object({ accessId: z.string(), userId: z.string() }))
    .mutation(async ({ input, ctx }) => {
      await assertSourceAccess(ctx.db, userIdOf(ctx), input.accessId, "MANAGE");
      if (input.userId === userIdOf(ctx)) {
        // Users can't lock themselves out of a data source.
        throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Et voi poistaa omaa käyttöoikeuttasi" });
      }
      await ctx.db.resourceGrant.deleteMany({ where: { accessId: input.accessId, userId: input.userId } });
      return { success: true };
    }),

  /** Moves a data source to another household; grants are kept. */
  moveSource: protectedProcedure
    .input(z.object({ accessId: z.string(), householdId: z.number() }))
    .mutation(async ({ input, ctx }) => {
      const source = await ctx.db.serviceAccess.findUnique({
        where: { accessId: input.accessId },
        select: {
          householdId: true,
          credential: {
            select: { type: true, email: true, password: true, token: true, tokenExpiresAt: true, loginError: true, loginErrorAt: true },
          },
        },
      });
      if (!source) throw new TRPCError({ code: "NOT_FOUND", message: "Tietolähdettä ei löytynyt" });
      if (!ctx.isInstanceAdmin) {
        await assertManager(ctx, source.householdId);
        await assertManager(ctx, input.householdId);
      } else if (!(await ctx.db.household.findUnique({ where: { id: input.householdId } }))) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Kotitaloutta ei löytynyt" });
      }
      // A stored login belongs to one household: the target gets its own copy
      // (or reuses one it already has for the same account).
      let credentialId: number | undefined;
      if (source.credential && source.householdId !== input.householdId) {
        const { type, email, ...secret } = source.credential;
        credentialId = (await ctx.db.serviceCredential.upsert({
          where: { householdId_type_email: { householdId: input.householdId, type, email } },
          update: {},
          create: { householdId: input.householdId, type, email, ...secret },
        })).id;
      }
      await ctx.db.serviceAccess.update({
        where: { accessId: input.accessId },
        data: { householdId: input.householdId, ...(credentialId ? { credentialId } : {}) },
      });
      return { success: true };
    }),
});
