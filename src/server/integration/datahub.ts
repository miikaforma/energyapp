import dayjs, { type Dayjs } from "dayjs";
import { db } from "@energyapp/server/db";
import {
  type energies,
  type electricity_observations,
  type contracts,
} from "@energyapp/generated/client";
import { type readingType } from "@energyapp/generated/enums";
import { TimePeriod } from "@energyapp/shared/enums";
import { meteringPointCode as toMeteringPointCode } from "@energyapp/utils/meteringPointCode";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);

interface UpdateParams {
  timePeriod: TimePeriod;
  meteringPointEAN: string;
  startDate: Dayjs;
  endDate: Dayjs;
  /** The metering point's reading type: BN01 measured, BN02 netted. */
  readingType: readingType;
}

const productType = "8716867000030";
// Datahub's request value for each reading type; the logger stores the code.
const readingTypeValue: Record<readingType, string> = {
  BN01: "0",
  BN02: "100",
};

/**
 * Fetches readings for one metering point through the FingridDatahubLogger
 * instance of its Datahub account (`endpoint`, #49).
 */
export const updateFromDatahub = async ({
  endpoint,
  timePeriod,
  meteringPointEAN,
  startDate,
  endDate,
  readingType,
  wholeMonths = true,
}: UpdateParams & { endpoint: string; wholeMonths?: boolean }): Promise<boolean | "unauthorized"> => {
  console.debug({ meteringPointEAN, startDate, endDate });

  if (timePeriod !== TimePeriod.PT1H && timePeriod !== TimePeriod.PT15M) {
    throw new Error(`Invalid time period: ${timePeriod}`);
  }

  const data = {
    MeteringPointEAN: meteringPointEAN,
    // The buttons fetch whole months; the background sync exactly its window (#51).
    PeriodStartTS: wholeMonths ? getStartDate(startDate) : toDatahubTime(startDate),
    PeriodEndTS: wholeMonths ? getEndDate(endDate) : toDatahubTime(endDate),
    UnitType: "kWh",
    ProductType: productType,
    SettlementRelevant: false,
    ResolutionDuration: timePeriod === TimePeriod.PT1H ? "PT1H" : "PT15M",
    ReadingType: readingTypeValue[readingType],
  };
  console.debug({ data });

  try {
    const response = await fetch(
      `${endpoint}/datahub/updateConsumptions`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(data),
      },
    );

    if (!response.ok) {
      if (response.status === 401) {
        return "unauthorized";
      }
      throw new Error(`HTTP error! status: ${response.status}`);
    }

    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
};

/**
 * Outcome of recalculating one metering point: `no_data` when there are no
 * readings in the range, `missing_contract` when some readings had no contract
 * (those are skipped, the rest are written).
 */
export type RecalculateResult = "ok" | "no_data" | "missing_contract" | "failed";

export const recalculateWithContract = async ({
  timePeriod,
  meteringPointEAN,
  startDate,
  endDate,
  readingType,
}: UpdateParams): Promise<RecalculateResult> => {
  console.debug({ meteringPointEAN, startDate, endDate });

  try {
    // Get observations from the database
    const observations = await db.electricity_observations.findMany({
      where: {
        period_start: {
          gte: dayjs(startDate).toDate(),
          lte: dayjs(endDate).toDate(),
        },
        metering_point_ean: meteringPointEAN,
        resolution_duration: timePeriod,
        product_type: productType,
        reading_type: readingType,
      },
    });

    if (!observations.length) {
      return "no_data";
    }

    // Get contracts from the database
    const contracts = await db.contracts.findMany({
      where: {
        metering_point_ean: meteringPointEAN,
      },
      include: {
        meteringPoint: true,
      },
    });

    if (!contracts.length) {
      return "missing_contract";
    }

    // Get spot prices from the database
    const spotPrices = await db.day_ahead_prices.findMany({
      where: {
        time: {
          gte: dayjs(startDate).toDate(),
          lte: dayjs(endDate).toDate(),
        },
      },
    });

    const pointTypes: string[] = [];
    const data: energies[] = [];
    let missingContract = 0;
    for (const observation of observations) {
      const meteringPointCode = toMeteringPointCode(observation.metering_point_ean);

      // Find the contract that matches the observation (end_date can be null so make sure there's only one match), crash if multiple matches
      const contract = contracts.find(
        (contract) =>
          contract.start_date <= observation.period_start &&
          (contract.end_date === null ||
            contract.end_date >= observation.period_start),
      );

      if (!contract) {
        missingContract++;
        continue;
      }

      // Get the spot price for the observation
      
      // Try to match PT15M spot price first
      let dayAheadPrice = spotPrices.find(
        (price) => price.time.getTime() === observation.period_start.getTime()
      );

      // If not found, fall back to PT1H spot price
      if (!dayAheadPrice) {
        const truncatedPeriodStart = dayjs(observation.period_start)
          .startOf("hour")
          .toDate();
        dayAheadPrice = spotPrices.find(
          (price) => price.time.getTime() === truncatedPeriodStart.getTime()
        );
      }

      let spotPrice = dayAheadPrice?.price ?? null;
      if (spotPrice !== null) {
        spotPrice /= 10.0;
      }

      pointTypes.push(contract.meteringPoint.type);
      const isConsumption = contract.meteringPoint.type === "AG01";

      data.push({
        time: observation.period_start,
        metering_point_code: meteringPointCode,
        measure_type: isConsumption ? 1 : 6,
        contract_type: contract.contract_type,
        source: observation.measurement_source,
        measure_unit: observation.unit_type,
        value: observation.quantity,
        energy_basic_fee: contract.basic_fee,
        energy_fee: get_energy_fee(contract, observation),
        energy_margin: get_energy_margin(contract),
        transfer_basic_fee: contract.basic_fee_transfer,
        transfer_fee: get_transfer_fee(contract, observation),
        transfer_tax_fee: contract.tax_fee_transfer,
        tax_percentage: contract.tax_percentage,
        night: is_night(contract, observation),
        spot_price: spotPrice ?? 0.0,
        resolution_duration: observation.resolution_duration,
      });
    }

    await addEnergiesToDb(data/*, new Set(pointTypes) */);

    if (missingContract > 0) {
      console.warn(`No contract for ${missingContract} readings of metering point ${meteringPointEAN} (${timePeriod})`);
      return "missing_contract";
    }
    return "ok";
  } catch (error) {
    console.error(error);
    return "failed";
  }
};

const toDatahubTime = (time: Dayjs): string => dayjs(time).utc().format("YYYY-MM-DDTHH:mm:ss.SSS[Z]");

const getStartDate = (time: Dayjs): string => {
  const newTime = dayjs(time).tz("Europe/Helsinki").startOf("month").utc();
  return newTime.format("YYYY-MM-DDTHH:mm:ss.SSS[Z]");
};

const getEndDate = (time: Dayjs): string => {
  const newTime = dayjs(time)
    .tz("Europe/Helsinki")
    .endOf("month")
    .add(1, "millisecond")
    .utc();
  return newTime.format("YYYY-MM-DDTHH:mm:ss.SSS[Z]");
};

export const refreshContinuousAggregates = async () => {
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_15min_by_15min', NULL, NULL);`;
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_hour_by_hour', NULL, NULL);`;
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_day_by_day', NULL, NULL);`;
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_month_by_month', NULL, NULL);`;
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_year_by_year', NULL, NULL);`;

  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_15min_by_15min', NULL, NULL);`;
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_hour_by_hour', NULL, NULL);`;
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_day_by_day', NULL, NULL);`;
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_month_by_month', NULL, NULL);`;
  await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_year_by_year', NULL, NULL);`;
}

export const addEnergiesToDb = async (data: energies[]/*, pointTypes: Set<string> */) => {
  //   await db.energies.createMany({
  //     data: data,
  //     skipDuplicates: true,
  //   });

  if (data.length === 0) {
    return;
  }

  // Avoid a single giant transaction here: under load Prisma can fail to acquire
  // a transaction connection (P2028). Run upserts in small concurrent chunks instead.
  const chunkSize = 50;

  for (let i = 0; i < data.length; i += chunkSize) {
    const chunk = data.slice(i, i + chunkSize);

    await Promise.all(
      chunk.map(async (energy) => {
        await db.energies.upsert({
          where: {
            time_metering_point_code_measure_type_resolution_duration: {
              time: energy.time,
              metering_point_code: energy.metering_point_code,
              measure_type: energy.measure_type,
              resolution_duration: energy.resolution_duration,
            },
          },
          update: energy,
          create: energy,
        });
      }),
    );
  }

  // Refresh the continuous aggregates
  // if (pointTypes.has("AG01")) {
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_15min_by_15min', NULL, NULL);`;
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_hour_by_hour', NULL, NULL);`;
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_day_by_day', NULL, NULL);`;
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_month_by_month', NULL, NULL);`;
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_consumption_year_by_year', NULL, NULL);`;
  // }
  // if (pointTypes.has("AG02")) {
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_15min_by_15min', NULL, NULL);`;
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_hour_by_hour', NULL, NULL);`;
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_day_by_day', NULL, NULL);`;
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_month_by_month', NULL, NULL);`;
  //   await db.$queryRaw`CALL refresh_continuous_aggregate('energies_production_year_by_year', NULL, NULL);`;
  // }
};

const get_energy_fee = (
  contract: contracts,
  observation: electricity_observations,
  //   spotPrice: number,
) => {
  switch (contract.contract_type) {
    case 2: // Fixed
    case 4: // Hybrid
      if (is_night(contract, observation)) {
        return contract.night_fee ?? 0.0;
      }
      return contract.day_fee ?? 0.0;
    case 3: // Spot
      return null;
    //   const margin = contract.margin ?? 0.0;
    //   const tax_percentage = contract.tax_percentage ?? 25.5;
    //   const no_tax_for_negative = contract.negative_no_tax ?? false;

    //   if (no_tax_for_negative && spotPrice < 0.0) {
    //     return spotPrice / 10.0 + margin;
    //   }
    //   return (spotPrice / 10.0) * (tax_percentage / 100.0 + 1.0) + margin;
    case 1: // None
    default:
      return 0.0;
  }
};

const get_energy_margin = (contract: contracts) => {
  switch (contract.contract_type) {
    case 2: // Fixed
    case 4: // Hybrid
      return null;
    case 3: // Spot
      return contract.margin ?? 0.0;
    case 1: // None
    default:
      return 0.0;
  }
};

const get_transfer_fee = (
  contract: contracts,
  observation: electricity_observations,
) => {
  if (is_night(contract, observation)) {
    return contract.night_fee_transfer ?? 0.0;
  }
  return contract.day_fee_transfer ?? 0.0;
};

const is_night = (
  contract: contracts,
  observation: electricity_observations,
) => {
  const hour = dayjs(observation.period_start).tz("Europe/Helsinki").hour();
  const nightStartHour = contract.night_start_hour ?? 22;
  const nightEndHour = contract.night_end_hour ?? 7;

  const isNight = hour >= nightStartHour || hour < nightEndHour;
  return isNight;
};
