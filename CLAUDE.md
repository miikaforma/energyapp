# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- `npm run dev` — runs Next.js dev server on port **3010** and the tRPC WebSocket server (`tsx watch src/server/ws-entry.ts`, port `TRPC_WS_PORT`, default 3001) concurrently.
- `npm run build` — production build (`output: "standalone"`). Set `SKIP_ENV_VALIDATION=true` to build without a full `.env` (as the Dockerfile does).
- `npm run start` — runs the standalone Next server (`node server.js`) plus the WS server.
- `npm run lint`; type-check with `npx tsc --noEmit`.
- Tests use the built-in `node:test` runner via tsx (there is no test script): `npx tsx --test src/utils/cheapestScheduleWindow.test.ts`. Run a single test with `--test-name-pattern "<name>"`.
- Database tests (access rules, households migration, household/admin routers): `node scripts/test-db.mjs` starts a throwaway TimescaleDB in Docker, applies every migration with `psql` (some migrations can't run inside Prisma's transaction), loads `scripts/test-db-seed.sql` before the households migration, runs the tests and removes the container (`TEST_DB_KEEP=1` keeps it). Each step times out after 3 minutes; tests that import the app router need `--test-force-exit` (the script passes it) because app modules keep DB connections open. Router tests fake Keycloak with `setKeycloakStatusSourceForTests` (`src/server/userStatus.ts`).
- `npm install` runs `prisma generate` (postinstall). The Prisma client is generated into `src/generated/` (gitignored) and imported as `@energyapp/generated/client`.

### Database / migrations (from MIGRATIONS.md)

PostgreSQL via Prisma 7 with the `@prisma/adapter-pg` driver adapter; config in `prisma.config.ts` (reads `DATABASE_URL` via dotenv). Schema changes are typically made in the DB first, then:

1. `npx prisma db pull`
2. `npx prisma migrate dev --name <name> --create-only`
3. If Prisma wants to reset the DB, decline; write the migration manually and run `npx prisma migrate resolve --applied <name>`
4. Production: `npx prisma migrate deploy`

The schema uses Prisma `views` (preview feature); view SQL lives in `prisma/views/public/`, and hand-run SQL (aggregation views, etc.) in `prisma/scripts_manual/`. Many tables (e.g. `day_ahead_prices`, `energies`) are time-series tables, and much of the reporting is done with raw SQL (`ctx.db.$queryRaw`) against these tables/views rather than Prisma model queries.

## Architecture

T3-stack app (Next.js 16 App Router, React 19, tRPC v10, NextAuth v4 with Keycloak, Prisma, Tailwind) for home energy monitoring: spot electricity prices, metered consumption/production (Datahub), solar (Solarman, Cbase forecast), MELCloud heat pumps, Shelly devices (consumption, notifications, scheduling), Ruuvi sensors, HomeWizard P1 meters, Fingrid grid data, and Tankille fuel prices. UI text is in Finnish. It is an installable PWA (Serwist service worker in `src/app/sw.ts`, served via rewrite `/sw.js` → `/serwist/sw.js`) with Web Push notifications.

- **Path alias**: `@energyapp/*` → `src/*`.
- **Env**: validated with `@t3-oss/env-nextjs` in `src/env.js`; new env vars must be added to both the schema and `runtimeEnv`.
- **tRPC**: routers in `src/server/api/routers/`, each must be registered in `src/server/api/root.ts`. Use `protectedProcedure` (from `src/server/api/trpc.ts`) for user data. Server components call tRPC through `src/trpc/server.ts` (`api`); client components use `src/trpc/react.tsx`, which uses a `splitLink`: subscriptions go over WebSocket (`wsLink`), everything else over HTTP batch stream.
- **Two server processes**: the Next app and a standalone WebSocket server (`src/server/ws.ts`) that serves the same `appRouter` for subscriptions, resolving the NextAuth session from request cookies. The HomeWizard live subscription is fed by Postgres `LISTEN homewizard_measurements_insert` (`src/server/homewizardListener.ts`) re-emitted through an in-process EventEmitter. Docker exposes 3000 (HTTP) and 3001 (WS).
- **Authorization model** (see `docs/adr/0001-…` and `GLOSSARY.md`): a data source (`serviceAccess` row, typed by `accessType`) belongs to one household. Users get access through household membership (role) and resource grants, at levels `VIEW` < `CONTROL` < `MANAGE`. The rules live in the `user_effective_access` view; routers check access only through `src/server/authz.ts` (`findAccessibleSources`, `listAccessible`, `assertAccess`, `getAccessLevel`) — never query `userAccess` (legacy, no longer read) or `resourceGrant` directly for checks. Data pages show one **selected household** at a time: pass `ctx.selectedHouseholdId` to the list helpers (`findAccessibleSources`, `listAccessible`, `listAllAccessible`); single-item checks (`assertAccess`) stay unscoped so direct links work. The selection comes from the `energyapp-household` cookie (`src/server/householdSelection.ts`, selector in the app bar). Keycloak handles sign-in and the live user/admin check (`src/server/userStatus.ts`). Datahub readings are fetched through one FingridDatahubLogger instance per **Datahub account** (`datahubAccount`, one person's login); the instance admin links each `meteringPoint` to an account (`datahubAccountId`) in Ylläpito, and unlinked points aren't fetched. The consumption and production pages (`datahub` router, routes `/consumptions/datahub`, `/productions/datahub`) read `energies` for one metering point of the selected household at a time (`src/server/meteredPoints.ts`, picker on the pages); `energies.metering_point_code` is the 8-digit code from the EAN (`src/utils/meteringPointCode.ts`). Cloud logins (MELCloud) are **service credentials** (`serviceCredential`, linked by `serviceAccess.credentialId`); passwords and tokens are encrypted with `CREDENTIALS_KEY` via `src/server/credentials.ts` and never returned by the API.
- **Route protection**: `src/proxy.ts` (Next 16's replacement for middleware) redirects unauthenticated users for `/productions/*` and `/consumptions/*` only, based on the session cookie.
- **Background jobs** run in the WebSocket server process (`src/server/ws-entry.ts`): the MELCloud hourly-data fetch (`src/server/melcloudSync.ts`, every 6 h, `MELCLOUD_SYNC=off` disables it), the Datahub fetch (`src/server/datahubSync.ts`, each household on its own schedule from `householdDatahubSync`, rules in `src/server/datahubSchedule.ts`; off unless `DATAHUB_SYNC=on`), the Ruuvi alert check (`src/server/ruuviAlerts/check.ts`, every minute, `RUUVI_ALERTS=off` disables it), the data source check (`src/server/dataSources/check.ts`, every 5 minutes, sources and limits in `src/shared/dataSources.ts`, `DATA_SOURCE_CHECK=off` disables it; tells instance admins when a logger stops delivering data, state in `dataSourceStatus`), and the notification sender (`src/server/notifications/sender.ts`, `NOTIFICATIONS=off` disables it).
- **Notifications** (#44): programs (ShellyLogger, DayAheadPrices, energyapp's own jobs) only insert facts into `notificationEvent`; an insert trigger wakes the sender through `LISTEN notification_event`. The sender writes the Finnish texts (`src/server/notifications/texts.ts`), picks recipients from `notificationPreference` checked against `user_effective_access` (a group: the user's own group, every device visible), skips quiet hours (`notificationSettings`), and sends each event once per push endpoint (`notificationDelivery`). Users choose on Asetukset → Ilmoitukset (`notification` router); push is turned on there per browser, not on page load. ShellyLogger records **runs** of consumption (`shelly_run`, devices and groups; a device consumes while its relay is on and power ≥ its `shellyDeviceSettings` threshold) and writes the Shelly events with the run as tag, so the end push replaces the start push. The Shelly consumption views read hourly continuous aggregates (`shelly_data_pt1h`, `shelly_consumption_pt1h`, grouped into Helsinki days/months/years); only the 15-minute view reads the minute rows. Ruuvi alerts (#63) are each user's own rules per sensor (`ruuviAlertRule`, alert state on the row, rules in `src/server/ruuviAlerts/evaluate.ts`); their events carry `notificationEvent.userId`, so the sender sends them to that user only (while they can still see the sensor), and a rule's `ignoreQuietHours` goes in the event data. The Shelly device and group pages show the runs (`shellyRun` router), and the device page has the settings form for household OWNER/ADMIN.
- **External integrations**: API clients in `src/server/integration/` (ENTSO-E, Datahub, Elring, MELCloud, Shelly scheduling) and `src/app/_fingrid/`. Most measurement tables are populated by external collectors; this app mostly reads them, with some on-demand update mutations (e.g. `useUpdateSpotPrices`, `useUpdateDatahub`).
- **Time-period pages**: data views use ISO-8601-like period segments as route folders (`PT5M`, `PT15M`, `PT1H`, `P1D`, `P1M`, `P1Y`). Each `page.tsx` is a thin wrapper rendering a shared component from `src/app/_components/Pages/` with a `TimePeriod` (and view type) from `src/shared/enums.ts`.
- **Frontend conventions**: shared components under `src/app/_components/` (grouped by kind: Charts, Descriptions, Forms, Navigation, ...); mutations wrapped as hooks in `src/app/_hooks/mutations/`; client state in zustand stores (`src/app/_stores/`). UI mixes MUI and Ant Design (theme setup in `_components/ThemeRegistry/`); charts use Chart.js and ApexCharts; dates use dayjs with utc/timezone plugins (Europe/Helsinki).
- **Shared types**: `src/shared/` holds enums, interfaces and constants used by both server and client.

## Deployment

The GitHub Actions workflow (`.github/workflows/ci.yml`, manual dispatch) builds amd64 and arm64 Docker images, pushes a multi-arch manifest to Docker Hub, and creates a GitHub release with a semver tag.

## Agent skills

### Issue tracker

Issues are tracked in GitHub Issues (`miikaforma/energyapp`) via the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

Default canonical labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
