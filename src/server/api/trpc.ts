/**
 * YOU PROBABLY DON'T NEED TO EDIT THIS FILE, UNLESS:
 * 1. You want to modify request context (see Part 1).
 * 2. You want to create a new middleware or type of procedure (see Part 3).
 *
 * TL;DR - This is where all the tRPC server stuff is created and plugged in. The pieces you will
 * need to use are documented accordingly near the end.
 */

import { initTRPC, TRPCError } from "@trpc/server";
import superjson from "superjson";
import { ZodError } from "zod";

import { getServerAuthSession } from "@energyapp/server/auth";
import { db } from "@energyapp/server/db";
import { getUserStatus } from "@energyapp/server/userStatus";
import { getSelectableHouseholds, pickHousehold, readHouseholdCookie } from "@energyapp/server/householdSelection";

/**
 * 1. CONTEXT
 *
 * This section defines the "contexts" that are available in the backend API.
 *
 * These allow you to access things when processing a request, like the database, the session, etc.
 *
 * This helper generates the "internals" for a tRPC context. The API handler and RSC clients each
 * wrap this and provides the required context.
 *
 * @see https://trpc.io/docs/server/context
 */
export const createTRPCContext = async (opts: { headers: Headers }) => {
  const session = await getServerAuthSession();

  return {
    db,
    session,
    ...opts,
  };
};

/**
 * 2. INITIALIZATION
 *
 * This is where the tRPC API is initialized, connecting the context and transformer. We also parse
 * ZodErrors so that you get typesafety on the frontend if your procedure fails due to validation
 * errors on the backend.
 */
const t = initTRPC.context<typeof createTRPCContext>().create({
  transformer: superjson,
  errorFormatter({ shape, error }) {
    return {
      ...shape,
      data: {
        ...shape.data,
        zodError:
          error.cause instanceof ZodError ? error.cause.flatten() : null,
      },
    };
  },
});

/**
 * 3. ROUTER & PROCEDURE (THE IMPORTANT BIT)
 *
 * These are the pieces you use to build your tRPC API. You should import these a lot in the
 * "/src/server/api/routers" directory.
 */

/**
 * This is how you create new routers and sub-routers in your tRPC API.
 *
 * @see https://trpc.io/docs/router
 */
export const createTRPCRouter = t.router;

/**
 * Public (unauthenticated) procedure
 *
 * This is the base piece you use to build new queries and mutations on your tRPC API. It does not
 * guarantee that a user querying is authorized, but you can still access user session data if they
 * are logged in.
 */
/** Logs procedures that take longer than this, so slow pages show up in the server log (#59). */
const SLOW_PROCEDURE_MS = 500;

const logSlowProcedures = t.middleware(async ({ path, type, next }) => {
  const start = performance.now();
  const result = await next();
  const ms = performance.now() - start;
  if (ms >= SLOW_PROCEDURE_MS) console.warn(`Slow tRPC ${type} ${path}: ${Math.round(ms)} ms`);
  return result;
});

export const publicProcedure = t.procedure.use(logSlowProcedures);

/**
 * Reusable middleware that enforces users are logged in before running the procedure.
 * Also checks the user live against Keycloak (cached): users disabled or deleted
 * there are signed out, and `isInstanceAdmin` comes from their realm roles.
 */
const enforceUserIsAuthed = t.middleware(async ({ ctx, next }) => {
  if (!ctx.session || !ctx.session.user) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  const status = await getUserStatus(ctx.db, ctx.session.user.id);
  if (!status.active) {
    throw new TRPCError({ code: "UNAUTHORIZED" });
  }
  // Data pages show one household at a time (ADR-0001, "Selected household").
  const selectableHouseholds = await getSelectableHouseholds(ctx.db, ctx.session.user.id);
  const selectedHouseholdId = pickHousehold(selectableHouseholds, readHouseholdCookie(ctx.headers));
  return next({
    ctx: {
      // infers the `session` as non-nullable
      session: { ...ctx.session, user: ctx.session.user },
      isInstanceAdmin: status.isInstanceAdmin,
      selectableHouseholds,
      // null = no filtering needed (one household or none).
      selectedHouseholdId: selectableHouseholds.length > 1 ? selectedHouseholdId : null,
    },
  });
});

/**
 * Protected (authenticated) procedure
 *
 * If you want a query or mutation to ONLY be accessible to logged in users, use this. It verifies
 * the session is valid and guarantees `ctx.session.user` is not null.
 *
 * @see https://trpc.io/docs/procedures
 */
export const protectedProcedure = publicProcedure.use(enforceUserIsAuthed);

/** Only for the instance admin (Keycloak realm role, see ADR-0001). */
export const adminProcedure = protectedProcedure.use(({ ctx, next }) => {
  if (!ctx.isInstanceAdmin) {
    throw new TRPCError({ code: "FORBIDDEN" });
  }
  return next();
});
