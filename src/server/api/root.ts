import { accessRouter } from "@energyapp/server/api/routers/access";
import { createTRPCRouter } from "@energyapp/server/api/trpc";
import { spotPriceRouter } from "@energyapp/server/api/routers/spotPrice";
import { melcloudRouter } from "@energyapp/server/api/routers/melcloud";
import { datahubRouter } from "@energyapp/server/api/routers/datahub";
import { homewizardRouter } from "@energyapp/server/api/routers/homewizard";
import { cbaseRouter } from "@energyapp/server/api/routers/cbase";
import { pvForecastRouter } from "@energyapp/server/api/routers/pvForecast";
import { solarmanRouter } from "@energyapp/server/api/routers/solarman";
import { fingridRouter } from "@energyapp/server/api/routers/fingrid";
import { shellyRouter } from "@energyapp/server/api/routers/shelly";
import { tankilleRouter } from "@energyapp/server/api/routers/tankille";
import { ruuviRouter } from "@energyapp/server/api/routers/ruuvi";
import { ruuviAlertRouter } from "@energyapp/server/api/routers/ruuviAlert";
import { contractRouter } from "@energyapp/server/api/routers/contract";
import { householdRouter } from "@energyapp/server/api/routers/household";
import { adminRouter } from "@energyapp/server/api/routers/admin";
import { credentialRouter } from "@energyapp/server/api/routers/credential";
import { datahubSyncRouter } from "@energyapp/server/api/routers/datahubSync";
import { notificationRouter } from "@energyapp/server/api/routers/notification";
import { shellyRunRouter } from "@energyapp/server/api/routers/shellyRun";

/**
 * This is the primary router for your server.
 *
 * All routers added in /api/routers should be manually added here.
 */
export const appRouter = createTRPCRouter({
  access: accessRouter,
  spotPrice: spotPriceRouter,
  melCloud: melcloudRouter,
  datahub: datahubRouter,
  cbase: cbaseRouter,
  pvForecast: pvForecastRouter,
  solarman: solarmanRouter,
  fingrid: fingridRouter,
  shelly: shellyRouter,
  tankille: tankilleRouter,
  ruuvi: ruuviRouter,
  ruuviAlert: ruuviAlertRouter,
  homewizard: homewizardRouter,
  contract: contractRouter,
  household: householdRouter,
  admin: adminRouter,
  credential: credentialRouter,
  datahubSync: datahubSyncRouter,
  notification: notificationRouter,
  shellyRun: shellyRunRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
