# Production rollout: household tenancy

Steps to take the household tenancy ([ADR-0001](../adr/0001-household-tenancy-and-app-owned-authorization.md)) to production. Phase 1 is #41. Add steps here as later phases add migrations.

Tried on the dev database (`electricity_test`) on 2026-12-13.

## 1. Before you start

- Back up the production database.
- Write down the email of your `user` row (the address Keycloak gives at sign-in) and of anyone who should be `ADMIN` (they can change device images and create metering points).
- Check that the commit you deploy includes `prisma/migrations/20261212000000_households`.

### Other services on the same database (checked 2026-12-13)

The migrations only add tables and columns; nothing existing is renamed or dropped. Of the collectors, only ShellyLogger touches energyapp's tables: it reads `serviceAccess` (`accessId`, `accessName`, `type`, `id`) and `_serviceAccessToshellyGroup`, and updates `serviceAccess."customData"`. All unchanged. ShellyLogger also sends the Shelly push notifications from `user_shelly_notification_preference`, `"userPushSubscription"` and its own `shelly_*` tables, and DayAheadPrices sends the spot-price pushes from `"userPushSubscription"`; the migrations don't touch those tables, so both keep working (and still send without checking access, #44). FingridDatahubLogger only reads `meteringPoint` (unchanged). Apart from that, CBaseLogger, DayAheadPrices (prices), ENTSO-ELogger, FingridLogger, HomeWizardLogger, MELCloudLogger, RuuviIngestor, SofarKTLXLogger, SolarmanLogger and WattiVahtiLogger only use their own tables.

- `serviceAccess."householdId"` is now required, so a hand-written `INSERT INTO "serviceAccess"` must give it (e.g. `1`), or it fails. No collector inserts rows.
- Not checked: the old `electricity-viewer-backend` / `electricity-viewer` (to be removed), and any Grafana dashboards or Home Assistant integrations that query this database. Since nothing is dropped or renamed, they can only break if they insert into `serviceAccess` or read its credential columns (`email`, `password`, `token`) for MELCloud, which are cleared after the rollout.

## 2. Bring the migration history up to date

Collectors (e.g. ShellyLogger's `02_shelly_state_and_notifications.sql`, HomeWizardLogger's `01_Initial.sql`) create some of the same objects as energyapp's migrations, so production may have objects that Prisma never recorded as applied. Dev had this problem.

```
npx prisma migrate status
```

For each pending migration *other than* `20261212000000_households`, check whether its objects already exist:

```sql
SELECT
  to_regtype('shelly_notification_event_type') IS NOT NULL AS "20260323_shelly_notifications",
  to_regclass('homewizard_measurements') IS NOT NULL       AS "20260420_homewizard_measurements",
  EXISTS (SELECT 1 FROM pg_enum WHERE enumlabel = 'METERING_POINT') AS "20260426_metering_points",
  to_regclass('homewizard_pt15m') IS NOT NULL               AS "20260730_homewizard_views",
  to_regclass('shelly_historical_data_device_time_idx') IS NOT NULL AS "20261129_shelly_device_latest_index";
```

- `true`: mark it applied: `npx prisma migrate resolve --applied <migration name>`.
- `false` for `20260730000000_homewizard_views`: Prisma can't apply it (`refresh_continuous_aggregate()` can't run inside its transaction). Run the file with `psql` (or paste it into a SQL client), then mark it applied.
- `20260420000000_homewizard_measurements` with `true`: also check that `accessType` has `HOMEWIZARD` (`SELECT 1 FROM pg_enum WHERE enumlabel = 'HOMEWIZARD'`). If it doesn't, run `ALTER TYPE "accessType" ADD VALUE 'HOMEWIZARD';` first.
- If `deploy` fails with **P3009** (a failed migration is recorded), mark that migration applied too if its objects exist, then run `deploy` again.

`migrate status` should then list only `20261212000000_households` and `20261214000000_service_credentials`.

## 3. Apply the households and credentials migrations

```
npx prisma migrate deploy
```

It creates one household ("Koti") that owns every data source, and turns every existing `userAccess` row into a resource grant: `MANAGE` for metering points, `CONTROL` for everything else. Nobody's access changes. `userAccess` stays in the database, so the **old app version keeps working** on the migrated database.

The credentials migration (#43) creates one service credential per MELCloud account (household + email) and links the MELCloud data sources to it. The passwords are copied as they are and encrypted by the app on first use (step 6b).

## 4. Make yourself the owner

With psql:

```
psql "$DATABASE_URL" -v owner_email='you@example.com' -f prisma/scripts_manual/household_owner.sql
```

Without psql (PowerShell, uses `DATABASE_URL`):

```powershell
(Get-Content prisma/scripts_manual/household_owner.sql -Raw) -replace ":'owner_email'", "'you@example.com'" | npx prisma db execute --stdin
```

It rolls back without changing anything if the email matches no user.

Optionally add admins:

```sql
INSERT INTO "householdMember" ("householdId", "userId", "role", "updatedAt")
SELECT (SELECT min(id) FROM household), id, 'ADMIN', now() FROM "user" WHERE email = 'second@example.com';
```

## 5. Verify the data

```sql
SELECT u.email, m.role FROM "householdMember" m JOIN "user" u ON u.id = m."userId";

SELECT u.email, e.type, e.level, count(*)
FROM user_effective_access e JOIN "user" u ON u.id = e."userId"
GROUP BY 1, 2, 3 ORDER BY 1, 2;
```

You should be `OWNER` with `MANAGE` on everything. The other users should have the same data sources as before.

## 6. Set up Keycloak (phase 2, #42)

The app checks every user live against Keycloak's admin API: disabled users are signed out, and the realm role `energyapp-admin` makes a user instance admin. In the production realm:

1. **Clients** → the energyapp client → *Capability config* → turn on **Service accounts roles** → Save.
2. **Service accounts roles** tab → **Assign role** → *Filter by clients* → `view-users`. In the `master` realm it's under **`master-realm`**; in other realms it's under **`realm-management`**.
3. **Realm roles** → **Create role** `energyapp-admin`.
4. **Users** → you → **Role mapping** → assign `energyapp-admin`.

Optional env vars: `KEYCLOAK_ADMIN_ROLE` (default `energyapp-admin`) and `HOUSEHOLD_CREATION` (`ADMIN_ONLY`, the default, or `ANY_USER`).

If this step is skipped, the app still works (fail open), but nobody gets the **Ylläpito** tab.

## 6b. Set the credentials key (#43)

Generate a key, separate from the dev one:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
```

Add it to the production environment as `CREDENTIALS_KEY`, and store a copy somewhere safe (e.g. your password manager). Without the key the app still runs, but MELCloud logins can't be added or changed; if the key is lost, the stored MELCloud passwords have to be entered again.

After the deploy, the first MELCloud use (the page or the background fetch, ~30 s after start) encrypts the copied passwords and clears the old plaintext copies on `serviceAccess`. To check:

```sql
SELECT email, left(password, 3) AS prefix, "loginError" FROM "serviceCredential";
SELECT count(*) FROM "serviceAccess" WHERE type = 'MELCLOUD' AND password IS NOT NULL; -- 0 once encrypted
```

The background fetch of MELCloud hourly data (#48) runs in the WebSocket server process. Set `MELCLOUD_SYNC=off` to disable it.

## 7. Deploy the app

Deploy the new image, which runs both processes: the Next app and the WebSocket server. Then click through as yourself and, if you can, as another user: Asetukset → Kotitaloudet (and Ylläpito as admin), the menus, Shelly (devices, groups, schedules), Ruuvi, HomeWizard (including live data), MELCloud, Solarman production, metering points and contracts.

**Rollback:** redeploy the previous app version. The migrated database works with it, so no schema rollback is needed. Grants changed after the rollout won't be visible to the old app, which reads `userAccess`. Once the new version has encrypted the MELCloud logins, the old version can't use them (it reads the cleared plaintext copies on `serviceAccess`); the MELCloud page then shows no new data until you roll forward again.

## 8. After the rollout

- Remove the `access-id` attribute (and its token mapper) from Keycloak users. The app no longer reads it.
- Known gap until the notifications redesign (#44): ShellyLogger sends notifications without checking access, so a user whose access is revoked may still get pushes.
- Later, once nothing reads it: drop the `userAccess` table (in a separate migration).
- Later, once all MELCloud logins are encrypted: drop the old credential columns (`email`, `password`, `token`, `tokenExpiresAt`, `refreshToken`, `refreshTokenExpiresAt`) from `serviceAccess`.
