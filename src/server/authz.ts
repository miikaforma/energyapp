import { TRPCError } from "@trpc/server";

import type { PrismaClient } from "@energyapp/generated/client";
import type { accessLevel, accessType } from "@energyapp/generated/enums";

/**
 * Authorization for data sources (ADR-0001). The rules live in the
 * `user_effective_access` view; this module is the only place the app reads
 * them. Never query `userAccess` / `resourceGrant` directly for access checks.
 */

export type AccessLevel = accessLevel;

type Db = Pick<PrismaClient, "user_effective_access">;

const LEVELS: readonly AccessLevel[] = ["VIEW", "CONTROL", "MANAGE"];

/** Levels at or above `minLevel`, e.g. CONTROL → [CONTROL, MANAGE]. */
export const levelsAtLeast = (minLevel: AccessLevel): AccessLevel[] =>
  LEVELS.slice(LEVELS.indexOf(minLevel));

/** The accessIds of the given type that the user can use at `minLevel` or above. */
export const listAccessible = async (
  db: Db,
  userId: string,
  type: accessType,
  minLevel: AccessLevel = "VIEW",
  /** The selected household (ctx.selectedHouseholdId); null or omitted = all. */
  householdId?: number | null,
): Promise<string[]> => {
  const rows = await db.user_effective_access.findMany({
    where: { userId, type, level: { in: levelsAtLeast(minLevel) }, ...(householdId ? { householdId } : {}) },
    select: { accessId: true },
  });
  return rows.map((row) => row.accessId);
};

/** Every accessId the user can use, of any type. */
export const listAllAccessible = async (db: Db, userId: string, householdId?: number | null): Promise<string[]> => {
  const rows = await db.user_effective_access.findMany({
    where: { userId, ...(householdId ? { householdId } : {}) },
    select: { accessId: true },
  });
  return rows.map((row) => row.accessId);
};

/** The data sources of the given type that the user can use, ordered by name. */
export const findAccessibleSources = async (
  db: Db & Pick<PrismaClient, "serviceAccess">,
  userId: string,
  type: accessType,
  minLevel: AccessLevel = "VIEW",
  householdId?: number | null,
) => {
  const accessIds = await listAccessible(db, userId, type, minLevel, householdId);
  if (accessIds.length === 0) return [];
  return db.serviceAccess.findMany({
    where: { accessId: { in: accessIds } },
    orderBy: { accessName: "asc" },
    select: {
      accessId: true,
      accessName: true,
      type: true,
      customData: true,
      availableFrom: true,
      availableTo: true,
    },
  });
};

/** The user's effective level on a data source of the given type, or null. */
export const getAccessLevel = async (
  db: Db,
  userId: string,
  accessId: string,
  type: accessType,
): Promise<AccessLevel | null> => {
  const row = await db.user_effective_access.findFirst({
    where: { userId, accessId, type },
    select: { level: true },
  });
  return row?.level ?? null;
};

/** Throws FORBIDDEN unless the user has `minLevel` or above on the data source, of any type. */
export const assertSourceAccess = async (
  db: Db,
  userId: string,
  accessId: string,
  minLevel: AccessLevel,
): Promise<AccessLevel> => {
  const row = await db.user_effective_access.findFirst({
    where: { userId, accessId },
    select: { level: true },
  });
  if (!row || !levelsAtLeast(minLevel).includes(row.level)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You don't have access to this data source",
    });
  }
  return row.level;
};

/** Throws FORBIDDEN unless the user has `minLevel` or above on the data source. */
export const assertAccess = async (
  db: Db,
  userId: string,
  accessId: string,
  type: accessType,
  minLevel: AccessLevel = "VIEW",
): Promise<AccessLevel> => {
  const level = await getAccessLevel(db, userId, accessId, type);
  if (!level || !levelsAtLeast(minLevel).includes(level)) {
    throw new TRPCError({
      code: "FORBIDDEN",
      message: "You don't have access to this data source",
    });
  }
  return level;
};
