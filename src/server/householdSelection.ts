import type { PrismaClient } from "@energyapp/generated/client";
import { Prisma } from "@energyapp/generated/client";
import { HOUSEHOLD_COOKIE } from "@energyapp/shared/constants";

/**
 * The selected household (ADR-0001): data pages show one household at a time.
 * Selectable are households the user is a member of or has access to a data
 * source in, ordered by name. The choice comes from a cookie; without a valid
 * one, the first household is selected.
 */

export type SelectableHousehold = { id: number; name: string };

export const readHouseholdCookie = (headers: Headers): string | undefined => {
  for (const part of (headers.get("cookie") ?? "").split(";")) {
    const [key, ...value] = part.trim().split("=");
    if (key === HOUSEHOLD_COOKIE) return decodeURIComponent(value.join("="));
  }
  return undefined;
};

export const pickHousehold = (households: SelectableHousehold[], cookieValue: string | undefined): number | null => {
  const wanted = Number(cookieValue);
  return households.find((household) => household.id === wanted)?.id ?? households[0]?.id ?? null;
};

export const getSelectableHouseholds = (db: Pick<PrismaClient, "$queryRaw">, userId: string) =>
  db.$queryRaw<SelectableHousehold[]>(Prisma.sql`
    SELECT h.id, h.name
    FROM household h
    WHERE h.id IN (
      SELECT "householdId" FROM "householdMember" WHERE "userId" = ${userId}
      UNION
      SELECT "householdId" FROM user_effective_access WHERE "userId" = ${userId}
    )
    ORDER BY h.name, h.id
  `);
