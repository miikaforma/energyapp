import { z } from "zod";

import {
  createTRPCRouter,
  protectedProcedure,
} from "@energyapp/server/api/trpc";
import dayjs, { type Dayjs } from "dayjs";
import { type IDatahubConsumption, type IContext, type IDatahubConsumptionResponse, type IDatahubProductionResponse, type IDatahubProduction, } from "@energyapp/shared/interfaces";
import { TimePeriod } from "@energyapp/shared/enums";
import { TRPCError } from "@trpc/server";
import { listMeteredPoints, pickMeteredPoint } from "@energyapp/server/meteredPoints";
import { type energies_production_15min_by_15min, type energies_production_day_by_day, type energies_production_hour_by_hour, type energies_production_month_by_month, type energies_production_year_by_year, type energies_consumption_15min_by_15min, type energies_consumption_day_by_day, type energies_consumption_hour_by_hour, type energies_consumption_month_by_month, type energies_consumption_year_by_year } from '@energyapp/generated/client';

const zodDay = z.custom<Dayjs>((val: unknown) => dayjs(val as string).isValid(), 'Invalid date');
const zodTimePeriod = z.nativeEnum(TimePeriod);

export const datahubRouter = createTRPCRouter({
  getConsumptions: protectedProcedure
    .input(z.object({ timePeriod: zodTimePeriod, startTime: zodDay, endTime: zodDay, meteringPointEan: z.string().nullish() }))
    .query(async ({ input, ctx }) => {
      // Only a consumption point the user can see in the selected household (#53).
      const point = await pickMeteredPoint(ctx, "AG01", input.meteringPointEan);
      if (!point) {
        return {
          timePeriod: input.timePeriod,
          summary: null,
          consumptions: [],
          consumptionEffect: { wholePeriod: null, hybridPeriod: null },
        } as unknown as IDatahubConsumptionResponse;
      }

      const [consumptionEffectWholePeriod, consumptionEffectHybridPeriod] =
        await Promise.all([
          getConsumptionEffectSummary(
            ctx,
            point.code,
            dayjs(input.startTime).toDate(),
            dayjs(input.endTime).toDate(),
            false
          ),
          getConsumptionEffectSummary(
            ctx,
            point.code,
            dayjs(input.startTime).toDate(),
            dayjs(input.endTime).toDate(),
            true
          ),
        ]);

      switch (input.timePeriod) {
        case TimePeriod.PT15M: {
          const [consumptions, summary] = await Promise.all([
            getPT15MConsumptions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getHourlyConsumptionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            consumptions,
            consumptionEffect: {
              wholePeriod: consumptionEffectWholePeriod,
              hybridPeriod: consumptionEffectHybridPeriod,
            },
          } as IDatahubConsumptionResponse;
        }
        case TimePeriod.PT1H: {
          const [consumptions, summary] = await Promise.all([
            getHourlyConsumptions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getHourlyConsumptionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            consumptions,
            consumptionEffect: {
              wholePeriod: consumptionEffectWholePeriod,
              hybridPeriod: consumptionEffectHybridPeriod,
            },
          } as IDatahubConsumptionResponse;
        }
        case TimePeriod.P1D: {
          const [consumptions, summary] = await Promise.all([
            getDailyConsumptions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getDailyConsumptionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            consumptions,
            consumptionEffect: {
              wholePeriod: consumptionEffectWholePeriod,
              hybridPeriod: consumptionEffectHybridPeriod,
            },
          } as IDatahubConsumptionResponse;
        }
        case TimePeriod.P1M: {
          const [consumptions, summary] = await Promise.all([
            getMonthlyConsumptions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getMonthlyConsumptionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            consumptions,
            consumptionEffect: {
              wholePeriod: consumptionEffectWholePeriod,
              hybridPeriod: consumptionEffectHybridPeriod,
            },
          } as IDatahubConsumptionResponse;
        }
        /* Not implemented fully, the summary is tricky */
        case TimePeriod.P1Y: {
          const [consumptions, summary] = await Promise.all([
            getYearlyConsumptions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getYearlyConsumptionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            consumptions,
          } as IDatahubConsumptionResponse;
        }
        default:
          return Promise.reject("Not implemented");
      }
    }),
  getProductions: protectedProcedure
    .input(z.object({ timePeriod: zodTimePeriod, startTime: zodDay, endTime: zodDay, meteringPointEan: z.string().nullish() }))
    .query(async ({ input, ctx }) => {
      // Only a production point the user can see in the selected household (#53).
      const point = await pickMeteredPoint(ctx, "AG02", input.meteringPointEan);
      if (!point) {
        return { timePeriod: input.timePeriod, summary: null, productions: [] } as unknown as IDatahubProductionResponse;
      }

      switch (input.timePeriod) {
        case TimePeriod.PT15M: {
          const [productions, summary] = await Promise.all([
            getPT15MProductions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getHourlyProductionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            productions,
          } as IDatahubProductionResponse;
        }
        case TimePeriod.PT1H: {
          const [productions, summary] = await Promise.all([
            getHourlyProductions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getHourlyProductionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            productions,
          } as IDatahubProductionResponse;
        }
        case TimePeriod.P1D: {
          const [productions, summary] = await Promise.all([
            getDailyProductions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getDailyProductionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            productions,
          } as IDatahubProductionResponse;
        }
        case TimePeriod.P1M: {
          const [productions, summary] = await Promise.all([
            getMonthlyProductions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getMonthlyProductionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            productions,
          } as IDatahubProductionResponse;
        }
        /* Not implemented fully, the summary is tricky */
        case TimePeriod.P1Y: {
          const [productions, summary] = await Promise.all([
            getYearlyProductions(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate()),
            getYearlyProductionSummary(ctx, point.code, dayjs(input.startTime).toDate(), dayjs(input.endTime).toDate())
          ]);

          return {
            timePeriod: input.timePeriod,
            summary,
            productions,
          } as IDatahubProductionResponse;
        }
        default:
          return Promise.reject("Not implemented");
      }
    }),
  /** The picker's options: consumption (AG01) or production (AG02) points in the selected household. */
  getMeteringPoints: protectedProcedure
    .input(z.object({ type: z.enum(["AG01", "AG02"]) }))
    .query(async ({ input, ctx }) => {
      const points = await listMeteredPoints(ctx, input.type);
      return points.map(({ ean, name }) => ({ ean, name }));
    }),
});

// Consumptions
const getPT15MConsumptions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption[]> => {
  return ctx.db.energies_consumption_15min_by_15min.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumptions: energies_consumption_15min_by_15min[]) => {
    return consumptions.map((consumption: energies_consumption_15min_by_15min) => {
      return {
        ...consumption,
        time: dayjs(consumption.time),
      } as IDatahubConsumption;
    });
  })
}

const getHourlyConsumptions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption[]> => {
  return ctx.db.energies_consumption_hour_by_hour.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumptions: energies_consumption_hour_by_hour[]) => {
    return consumptions.map((consumption: energies_consumption_hour_by_hour) => {
      return {
        ...consumption,
        time: dayjs(consumption.time),
      } as IDatahubConsumption;
    });
  })
}

const getDailyConsumptions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption[]> => {
  return ctx.db.energies_consumption_day_by_day.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumptions: energies_consumption_day_by_day[]) => {
    return consumptions.map((consumption: energies_consumption_day_by_day) => {
      return {
        ...consumption,
        time: dayjs(consumption.time),
      } as IDatahubConsumption;
    });
  })
}

const getMonthlyConsumptions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption[]> => {
  return ctx.db.energies_consumption_month_by_month.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumptions: energies_consumption_month_by_month[]) => {
    return consumptions.map((consumption: energies_consumption_month_by_month) => {
      return {
        ...consumption,
        time: dayjs(consumption.time),
      } as IDatahubConsumption;
    });
  })
}

const getYearlyConsumptions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption[]> => {
  return ctx.db.energies_consumption_year_by_year.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumptions: energies_consumption_year_by_year[]) => {
    return consumptions.map((consumption: energies_consumption_year_by_year) => {
      return {
        ...consumption,
        time: dayjs(consumption.time),
      } as IDatahubConsumption;
    });
  })
}


const getHourlyConsumptionSummary = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption | null> => {
  return ctx.db.energies_consumption_day_by_day.findFirst({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumption) => {
    if (!consumption) return Promise.resolve(null);

    return {
      ...consumption,
      time: dayjs(consumption.time),
    } as IDatahubConsumption;
  })
}

const getDailyConsumptionSummary = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption | null> => {
  return ctx.db.energies_consumption_month_by_month.findFirst({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumption) => {
    if (!consumption) return Promise.resolve(null);

    return {
      ...consumption,
      time: dayjs(consumption.time),
    } as IDatahubConsumption;
  })
}

const getMonthlyConsumptionSummary = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption | null> => {
  return ctx.db.energies_consumption_year_by_year.findFirst({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumption) => {
    if (!consumption) return Promise.resolve(null);

    return {
      ...consumption,
      time: dayjs(consumption.time),
    } as IDatahubConsumption;
  })
}

const getYearlyConsumptionSummary = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubConsumption | null> => {
  return ctx.db.energies_consumption_year_by_year.findFirst({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((consumption) => {
    if (!consumption) return Promise.resolve(null);

    return {
      ...consumption,
      time: dayjs(consumption.time),
    } as IDatahubConsumption;
  })
}

// Productions
const getPT15MProductions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction[]> => {
  return ctx.db.energies_production_15min_by_15min.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((productions: energies_production_15min_by_15min[]) => {
    return productions.map((production: energies_production_15min_by_15min) => {
      return {
        ...production,
        time: dayjs(production.time),
      } as IDatahubProduction;
    });
  })
}

const getHourlyProductions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction[]> => {
  return ctx.db.energies_production_hour_by_hour.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((productions: energies_production_hour_by_hour[]) => {
    return productions.map((production: energies_production_hour_by_hour) => {
      return {
        ...production,
        time: dayjs(production.time),
      } as IDatahubProduction;
    });
  })
}

const getDailyProductions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction[]> => {
  return ctx.db.energies_production_day_by_day.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((productions: energies_production_day_by_day[]) => {
    return productions.map((production: energies_production_day_by_day) => {
      return {
        ...production,
        time: dayjs(production.time),
      } as IDatahubProduction;
    });
  })
}

const getMonthlyProductions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction[]> => {
  return ctx.db.energies_production_month_by_month.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((productions: energies_production_month_by_month[]) => {
    return productions.map((production: energies_production_month_by_month) => {
      return {
        ...production,
        time: dayjs(production.time),
      } as IDatahubProduction;
    });
  })
}

const getYearlyProductions = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction[]> => {
  return ctx.db.energies_production_year_by_year.findMany({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((productions: energies_production_year_by_year[]) => {
    return productions.map((production: energies_production_year_by_year) => {
      return {
        ...production,
        time: dayjs(production.time),
      } as IDatahubProduction;
    });
  })
}


const getHourlyProductionSummary = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction | null> => {
  return ctx.db.energies_production_day_by_day.findFirst({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((production) => {
    if (!production) return Promise.resolve(null);

    return {
      ...production,
      time: dayjs(production.time),
    } as IDatahubProduction;
  })
}

const getDailyProductionSummary = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction | null> => {
  return ctx.db.energies_production_month_by_month.findFirst({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((production) => {
    if (!production) return Promise.resolve(null);

    return {
      ...production,
      time: dayjs(production.time),
    } as IDatahubProduction;
  })
}

const getMonthlyProductionSummary = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction | null> => {
  return ctx.db.energies_production_year_by_year.findFirst({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((production) => {
    if (!production) return Promise.resolve(null);

    return {
      ...production,
      time: dayjs(production.time),
    } as IDatahubProduction;
  })
}

const getYearlyProductionSummary = (ctx: IContext, code: string, startTime: Date, endTime: Date): Promise<IDatahubProduction | null> => {
  return ctx.db.energies_production_year_by_year.findFirst({
    orderBy: { time: "asc" },
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
    },
  }).then((production) => {
    if (!production) return Promise.resolve(null);

    return {
      ...production,
      time: dayjs(production.time),
    } as IDatahubProduction;
  })
}

const getConsumptionEffectSummary = async (
  ctx: IContext,
  code: string,
  startTime: Date,
  endTime: Date,
  hybridOnly: boolean
) => {
  console.log("Fetching consumption effect summary from", startTime, "to", endTime, "hybridOnly:", hybridOnly);
  
  const rows = await ctx.db.energies_consumption_15min_by_15min.findMany({
    where: {
      metering_point_code: code,
      time: {
        gte: startTime,
        lte: endTime,
      },
      ...(hybridOnly ? { contract_type: 4 } : {}),
    },
  });

  if (rows.length === 0) {
    return null;
  }

  const energyConsumption = rows.reduce(
    (sum, row) => sum + (row.energy_consumption ?? 0),
    0
  );

  const energyFeeSpotNoMargin = rows.reduce(
    (sum, row) => sum + (row.energy_fee_spot_no_margin ?? 0),
    0
  );

  const spotPriceWithTax =
    rows.reduce(
      (sum, row) => sum + (row.spot_price_with_tax ?? 0),
      0
    ) / rows.length;

  const consumptionEffect =
    energyConsumption !== 0
      ? (
        energyFeeSpotNoMargin -
        energyConsumption * spotPriceWithTax
      ) / energyConsumption
      : 0;

  return {
    energyConsumption,
    energyFeeSpotNoMargin,
    spotPriceWithTax,
    consumptionEffect,
  };
};

