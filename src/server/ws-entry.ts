import "dotenv/config";

import "./ws";

import { env } from "@energyapp/env";
import { db } from "@energyapp/server/db";
import { startMelcloudSync } from "@energyapp/server/melcloudSync";
import { startDatahubSync } from "@energyapp/server/datahubSync";
import { startNotificationSender } from "@energyapp/server/notifications/sender";
import { startRuuviAlerts } from "@energyapp/server/ruuviAlerts/check";
import { startDataSourceCheck } from "@energyapp/server/dataSources/check";

// The WS server is the app's long-running process, so background jobs live here.
if (env.MELCLOUD_SYNC === "on") startMelcloudSync(db);
if (env.DATAHUB_SYNC === "on") startDatahubSync(db);
if (env.NOTIFICATIONS === "on") startNotificationSender(db);
if (env.RUUVI_ALERTS === "on") startRuuviAlerts(db);
if (env.DATA_SOURCE_CHECK === "on") startDataSourceCheck(db);
