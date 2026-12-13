import type { accountingPointType } from "@energyapp/generated/enums";
import { findAccessibleSources } from "@energyapp/server/authz";
import { type IContext } from "@energyapp/shared/interfaces";
import { meteringPointCode } from "@energyapp/utils/meteringPointCode";

// Consumption (AG01) and production (AG02) pages show one metering point of the
// selected household at a time (#53).

export type MeteredPoint = { ean: string; code: string; name: string | null };

/** The user's metering points of this type in the selected household, by name. */
export const listMeteredPoints = async (ctx: IContext, type: accountingPointType): Promise<MeteredPoint[]> => {
  const sources = await findAccessibleSources(ctx.db, ctx.session?.user?.id ?? "", "METERING_POINT", "VIEW", ctx.selectedHouseholdId);
  if (sources.length === 0) return [];
  const points = await ctx.db.meteringPoint.findMany({
    where: { metering_point_ean: { in: sources.map((source) => source.accessId) }, type },
    select: { metering_point_ean: true },
  });
  const eans = new Set(points.map((point) => point.metering_point_ean));
  return sources
    .filter((source) => eans.has(source.accessId))
    .map((source) => ({ ean: source.accessId, code: meteringPointCode(source.accessId), name: source.accessName }));
};

/** The requested point if the user can see it there, otherwise the first one. */
export const pickMeteredPoint = async (ctx: IContext, type: accountingPointType, ean?: string | null) => {
  const points = await listMeteredPoints(ctx, type);
  return points.find((point) => point.ean === ean) ?? points[0] ?? null;
};
