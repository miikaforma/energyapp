import { createTRPCRouter, protectedProcedure } from "@energyapp/server/api/trpc";
import { accessiblePlantIds } from "@energyapp/server/api/routers/solarman";
import { Prisma } from "@energyapp/generated/client";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { z } from "zod";

dayjs.extend(utc);
dayjs.extend(timezone);

const TZ = "Europe/Helsinki";
const zDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** Start and end (exclusive) of Helsinki days `from`..`to`. */
const dayBounds = (from: string, to: string) => ({
  start: dayjs.tz(from, TZ).startOf("day").toDate(),
  end: dayjs.tz(to, TZ).add(1, "day").startOf("day").toDate(),
});

/**
 * PV production forecasts (PVForecast and CBase) next to measured production.
 *
 * Units: everything comes back as mean power in W per interval (forecasts are
 * already W; measured Solarman production is Wh per interval and is converted)
 * and as kWh per Helsinki day. Times are the START of the interval: CBase stores
 * the end of the hour, so its rows are shifted back an hour here.
 */
export const pvForecastRouter = createTRPCRouter({
  /** One Helsinki day in 15-minute slots. */
  day: protectedProcedure.input(z.object({ date: zDate })).query(async ({ ctx, input }) => {
    const { start, end } = dayBounds(input.date, input.date);
    const plants = await accessiblePlantIds(ctx);

    const [pvf, cbase, actual] = await Promise.all([
      ctx.db.pv_forecast_latest.findMany({
        where: { time: { gte: start, lt: end } },
        orderBy: { time: "asc" },
        select: { time: true, power_w: true, issued_at: true, ghi: true, temperature: true, cloud_cover: true, wind: true, source: true },
      }),
      ctx.db.$queryRaw<{ time: Date; power_w: number | null }[]>`
        SELECT time - INTERVAL '1 hour' AS time, pv_po AS power_w
        FROM cbase_pv_forecast
        WHERE time > ${start} AND time <= ${end}
        ORDER BY 1`,
      plants.length === 0
        ? Promise.resolve([] as { time: Date; wh: number }[])
        : ctx.db.$queryRaw<{ time: Date; wh: number }[]>`
            SELECT time_bucket('15 minutes', time) AS time, SUM(production)::float AS wh
            FROM solarman_production_15m_live
            WHERE plant_id = ANY(${plants}::int[]) AND time >= ${start} AND time < ${end}
            GROUP BY 1 ORDER BY 1`,
    ]);

    return {
      pvForecast: pvf.map((r) => ({
        time: r.time.toISOString(),
        powerW: r.power_w,
        issuedAt: r.issued_at.toISOString(),
        ghi: r.ghi,
        temperature: r.temperature,
        cloudCover: r.cloud_cover,
        wind: r.wind,
        source: r.source,
      })),
      cbase: cbase.map((r) => ({ time: r.time.toISOString(), powerW: r.power_w ?? 0 })),
      // Wh per 15 minutes → mean W.
      actual: actual.map((r) => ({ time: r.time.toISOString(), powerW: Number(r.wh) * 4 })),
      hasSolarman: plants.length > 0,
    };
  }),

  /** kWh per Helsinki day for both forecasts and measured production. */
  days: protectedProcedure.input(z.object({ from: zDate, to: zDate })).query(async ({ ctx, input }) => {
    const { start, end } = dayBounds(input.from, input.to);
    const plants = await accessiblePlantIds(ctx);

    const [pvf, cbase, actual] = await Promise.all([
      ctx.db.$queryRaw<{ day: Date; kwh: number; slots: number }[]>`
        SELECT time_bucket('1 day', time, ${TZ}) AS day, (SUM(power_w) / 4000)::float AS kwh, COUNT(*)::int AS slots
        FROM pv_forecast_latest
        WHERE time >= ${start} AND time < ${end}
        GROUP BY 1 ORDER BY 1`,
      ctx.db.$queryRaw<{ day: Date; kwh: number; slots: number }[]>`
        SELECT time_bucket('1 day', time - INTERVAL '1 hour', ${TZ}) AS day, (SUM(pv_po) / 1000)::float AS kwh, COUNT(*)::int AS slots
        FROM cbase_pv_forecast
        WHERE time > ${start} AND time <= ${end}
        GROUP BY 1 ORDER BY 1`,
      plants.length === 0
        ? Promise.resolve([] as { day: Date; kwh: number }[])
        : ctx.db.$queryRaw<{ day: Date; kwh: number }[]>`
            SELECT time_bucket('1 day', time, ${TZ}) AS day, (SUM(production) / 1000)::float AS kwh
            FROM solarman_production_15m_live
            WHERE plant_id = ANY(${plants}::int[]) AND time >= ${start} AND time < ${end}
            GROUP BY 1 ORDER BY 1`,
    ]);

    const key = (d: Date) => dayjs(d).tz(TZ).format("YYYY-MM-DD");
    const days: string[] = [];
    for (let d = dayjs(input.from); !d.isAfter(dayjs(input.to)); d = d.add(1, "day")) days.push(d.format("YYYY-MM-DD"));
    return days.map((day) => {
      const n = pvf.find((r) => key(r.day) === day);
      const c = cbase.find((r) => key(r.day) === day);
      const a = actual.find((r) => key(r.day) === day);
      return {
        day,
        pvForecastKwh: n ? Number(n.kwh) : null,
        // A day is complete with 92–100 slots (clock changes); fewer means the forecast starts or ends that day.
        pvForecastComplete: n ? Number(n.slots) >= 92 : false,
        cbaseKwh: c ? Number(c.kwh) : null,
        cbaseComplete: c ? Number(c.slots) >= 23 : false,
        actualKwh: a ? Number(a.kwh) : null,
      };
    });
  }),

  range: protectedProcedure.query(async ({ ctx }) => {
    const [pvf, cbase] = await Promise.all([
      ctx.db.pv_forecast_latest.aggregate({ _min: { time: true }, _max: { time: true } }),
      ctx.db.cbase_pv_forecast.aggregate({ _min: { time: true }, _max: { time: true } }),
    ]);
    const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
    return {
      pvForecast: { min: iso(pvf._min.time), max: iso(pvf._max.time) },
      cbase: { min: iso(cbase._min.time), max: iso(cbase._max.time) },
    };
  }),
});
