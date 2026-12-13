import type { householdRole } from "@energyapp/generated/enums";

/**
 * Who may change household membership (ADR-0001). An OWNER can do anything;
 * an ADMIN can add, change and remove MEMBERs and VIEWERs only. Anyone may
 * leave. The last OWNER can never be removed or demoted (checked by callers
 * with the owner count).
 */

export type HouseholdRole = householdRole;

const isManager = (role: HouseholdRole | null) => role === "OWNER" || role === "ADMIN";
const isPlain = (role: HouseholdRole | null) => role === "MEMBER" || role === "VIEWER";

/** May `actor` give `target` (currently `from`, null if not a member) the role `to`? */
export const canAssignRole = (
  actor: HouseholdRole | null,
  from: HouseholdRole | null,
  to: HouseholdRole,
): boolean => {
  if (actor === "OWNER") return true;
  if (actor === "ADMIN") return (from === null || isPlain(from)) && isPlain(to);
  return false;
};

/** May `actor` remove a member with role `target`? `self` when removing themselves. */
export const canRemoveMember = (
  actor: HouseholdRole | null,
  target: HouseholdRole,
  self: boolean,
): boolean => {
  if (self) return actor !== null;
  if (actor === "OWNER") return true;
  if (actor === "ADMIN") return isPlain(target);
  return false;
};

/** Would this change leave the household without an OWNER? */
export const removesLastOwner = (
  ownerCount: number,
  from: HouseholdRole | null,
  to: HouseholdRole | null,
): boolean => from === "OWNER" && to !== "OWNER" && ownerCount <= 1;

export const canManageHousehold = isManager;
