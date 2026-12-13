import { accessRouter } from "@energyapp/server/api/routers/access";
import { createTRPCRouter } from "@energyapp/server/api/trpc";
import { spotPriceRouter } from "@energyapp/server/api/routers/spotPrice";
import { melcloudRouter } from "@energyapp/server/api/routers/melcloud";
import { wattivahtiRouter } from "@energyapp/server/api/routers/wattivahti";
import { homewizardRouter } from "@energyapp/server/api/routers/homewizard";
import { cbaseRouter } from "@energyapp/server/api/routers/cbase";
import { solarmanRouter } from "@energyapp/server/api/routers/solarman";
import { fingridRouter } from "@energyapp/server/api/routers/fingrid";
import { pushSubscriptionRouter } from "@energyapp/server/api/routers/pushSubscription";
import { shellyRouter } from "@energyapp/server/api/routers/shelly";
import { tankilleRouter } from "@energyapp/server/api/routers/tankille";
import { ruuviRouter } from "@energyapp/server/api/routers/ruuvi";
import { contractRouter } from "@energyapp/server/api/routers/contract";
import { householdRouter } from "@energyapp/server/api/routers/household";
import { adminRouter } from "@energyapp/server/api/routers/admin";
import { credentialRouter } from "@energyapp/server/api/routers/credential";

/**
 * This is the primary router for your server.
 *
 * All routers added in /api/routers should be manually added here.
 */
export const appRouter = createTRPCRouter({
  access: accessRouter,
  spotPrice: spotPriceRouter,
  melCloud: melcloudRouter,
  wattivahti: wattivahtiRouter,
  cbase: cbaseRouter,
  solarman: solarmanRouter,
  fingrid: fingridRouter,
  pushSubscription: pushSubscriptionRouter,
  shelly: shellyRouter,
  tankille: tankilleRouter,
  ruuvi: ruuviRouter,
  homewizard: homewizardRouter,
  contract: contractRouter,
  household: householdRouter,
  admin: adminRouter,
  credential: credentialRouter,
});

// export type definition of API
export type AppRouter = typeof appRouter;
