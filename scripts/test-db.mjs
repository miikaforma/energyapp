// Runs the database tests against a throwaway TimescaleDB container:
// starts it, applies every migration, runs the database tests, removes it.
//
//   node scripts/test-db.mjs [extra node --test args]
//
// Needs Docker. Set TEST_DB_KEEP=1 to leave the container running.
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";

const name = "energyapp-testdb";
const port = process.env.TEST_DB_PORT ?? "54329";
const url = `postgresql://postgres:test@localhost:${port}/energyapp_test`;
const STEP_TIMEOUT_MS = 3 * 60_000;
const run = (cmd, args, opts = {}) =>
  execFileSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32", ...opts });

spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
run("docker", [
  "run", "-d", "--name", name,
  "-e", "POSTGRES_PASSWORD=test", "-e", "POSTGRES_DB=energyapp_test",
  "-p", `${port}:5432`, "timescale/timescaledb:latest-pg17",
], { stdio: ["ignore", "ignore", "inherit"] });

let status = 1;
try {
  const deadline = Date.now() + 60_000;
  // Over TCP: during initdb the temporary server only listens on the Unix
  // socket, and the image's init scripts may still be running.
  while (spawnSync("docker", ["exec", name, "psql", "-h", "127.0.0.1", "-U", "postgres", "-d", "energyapp_test", "-c", "select 1"], { stdio: "ignore" }).status !== 0) {
    if (Date.now() > deadline) throw new Error("Test database did not start");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const env = { ...process.env, DATABASE_URL: url, TEST_DATABASE_URL: url, SKIP_ENV_VALIDATION: "true", NODE_ENV: "test" };
  // Applied with psql rather than `prisma migrate deploy`: psql runs each
  // statement on its own, and some migrations CALL timescale procedures
  // that refuse to run inside a transaction.
  const psql = (file, vars = []) => {
    const args = ["exec", "-i", name, "psql", "-q", "-v", "ON_ERROR_STOP=1", ...vars, "-U", "postgres", "-d", "energyapp_test"];
    const result = spawnSync("docker", args, { input: readFileSync(file), stdio: ["pipe", "ignore", "pipe"], timeout: STEP_TIMEOUT_MS });
    if (result.status !== 0) throw new Error(`${file} failed:\n${result.stderr}`);
  };
  const migrations = readdirSync("prisma/migrations", { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  for (const migration of migrations) {
    // Old-model data, so the households migration's data steps get tested.
    if (migration === "20261212000000_households") psql("scripts/test-db-seed.sql");
    psql(`prisma/migrations/${migration}/migration.sql`);
  }
  psql("prisma/scripts_manual/household_owner.sql", ["-v", "owner_email=owner@test"]);
  // The consumption and production views the data pages read (#53).
  psql("prisma/scripts_manual/energies_consumption_views.sql");
  psql("prisma/scripts_manual/energies_production_views.sql");
  psql("prisma/scripts_manual/datahub_account.sql", ["-v", "account_name=Koti", "-v", "endpoint=http://datahub:80/"]);

  // The migration tests must see the seeded data before the authz tests
  // truncate it (node --test sorts files, so run them as separate steps).
  status = 0;
  for (const file of [
    "src/server/householdsMigration.test.ts",
    "src/server/serviceCredentialsMigration.test.ts",
    "src/server/datahubAccountScript.test.ts",
    "src/server/notificationsMigration.test.ts",
    "src/server/authz.test.ts",
    "src/server/api/routers/household.test.ts",
    "src/server/api/routers/credential.test.ts",
    "src/server/api/routers/fingrid.test.ts",
    "src/server/api/routers/notification.test.ts",
    "src/server/api/routers/shellyRun.test.ts",
    "src/server/ruuviAlerts/check.test.ts",
    "src/server/dataSources/check.test.ts",
  ]) {
    // --test-force-exit: the app's modules keep connections open (e.g. the
    // HomeWizard LISTEN client). The timeout turns any hang into a failure.
    const result = spawnSync(
      "npx",
      ["tsx", "--test", "--test-force-exit", ...process.argv.slice(2), file],
      { stdio: "inherit", env, shell: process.platform === "win32", timeout: STEP_TIMEOUT_MS },
    );
    if (result.error || result.signal) console.error(`${file}: did not finish within ${STEP_TIMEOUT_MS / 1000} s`);
    if (result.status !== 0) status = result.status ?? 1;
  }
} finally {
  if (!process.env.TEST_DB_KEEP) spawnSync("docker", ["rm", "-f", name], { stdio: "ignore" });
}
process.exit(status);
