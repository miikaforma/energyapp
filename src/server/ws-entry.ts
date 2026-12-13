import "dotenv/config";

import "./ws";

import { env } from "@energyapp/env";
import { db } from "@energyapp/server/db";
import { startMelcloudSync } from "@energyapp/server/melcloudSync";

// The WS server is the app's long-running process, so background jobs live here.
if (env.MELCLOUD_SYNC === "on") startMelcloudSync(db);
