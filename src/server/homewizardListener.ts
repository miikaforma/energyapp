import { EventEmitter } from "events";
import { Client } from "pg";
import { env } from "@energyapp/env";

// Singleton event emitter for app-wide notifications
export const notificationEmitter = new EventEmitter();

// Only start listener once (in dev, hot reload can cause multiple)
if (!globalThis.__homewizardListenerStarted) {
  globalThis.__homewizardListenerStarted = true;

  // Reconnects after a lost connection or a failed connect (e.g. the database is
  // full), instead of crashing the WebSocket process.
  const listen = async () => {
    const pgClient = new Client({
      connectionString: process.env.DATABASE_URL ?? env.DATABASE_URL,
    });
    let retrying = false;
    const retry = (error: unknown) => {
      if (retrying) return; // a failed connect can both reject and emit "error"
      retrying = true;
      console.warn(`HomeWizard listener: ${String(error)}; retrying in 10 s`);
      pgClient.removeAllListeners();
      void pgClient.end().catch(() => undefined);
      setTimeout(() => void listen(), 10_000);
    };
    pgClient.on("error", retry);
    pgClient.on("notification", (msg) => {
      if (msg.channel === "homewizard_measurements_insert" && msg.payload) {
        try {
          const data = JSON.parse(msg.payload) as unknown;
          notificationEmitter.emit("homewizard_measurements_insert", data);
        } catch {
          // Ignore a malformed payload.
        }
      }
    });
    try {
      await pgClient.connect();
      await pgClient.query("LISTEN homewizard_measurements_insert");
    } catch (error) {
      retry(error);
    }
  };
  void listen();
}
