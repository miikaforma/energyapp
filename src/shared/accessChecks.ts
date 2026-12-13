// Which pages a household's data sources unlock (#53). Metered consumption and
// production follow the household's metering points (AG01 / AG02).

type Access = { type: string; meteringPointType?: string };

export const hasConsumptionMeteringPoint = (accesses: Access[]) =>
  accesses.some((access) => access.type === "METERING_POINT" && access.meteringPointType === "AG01");

export const hasProductionMeteringPoint = (accesses: Access[]) =>
  accesses.some((access) => access.type === "METERING_POINT" && access.meteringPointType === "AG02");
