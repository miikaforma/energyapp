# Production rollout: household tenancy

Steps to take the household tenancy ([ADR-0001](../adr/0001-household-tenancy-and-app-owned-authorization.md)) to production. Phase 1 is #41. Add steps here as later phases add migrations.

Tried on the dev database (`electricity_test`) on 2026-12-13.

## 1. Before you start

- Back up the production database.
- Write down the email of your `user` row (the address Keycloak gives at sign-in) and of anyone who should be `ADMIN` (they can change device images and create metering points).
- Check that the commit you deploy includes `prisma/migrations/20261212000000_households`.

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

`migrate status` should then list only `20261212000000_households`.

## 3. Apply the households migration

```
npx prisma migrate deploy
```

It creates one household ("Koti") that owns every data source, and turns every existing `userAccess` row into a resource grant: `MANAGE` for metering points, `CONTROL` for everything else. Nobody's access changes. `userAccess` stays in the database, so the **old app version keeps working** on the migrated database.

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

## 7. Deploy the app

Deploy the new image, which runs both processes: the Next app and the WebSocket server. Then click through as yourself and, if you can, as another user: Asetukset → Kotitaloudet (and Ylläpito as admin), the menus, Shelly (devices, groups, schedules), Ruuvi, HomeWizard (including live data), MELCloud, Solarman production, metering points and contracts.

**Rollback:** redeploy the previous app version. The migrated database works with it, so no schema rollback is needed. Grants changed after the rollout won't be visible to the old app, which reads `userAccess`.

## 8. After the rollout

- Remove the `access-id` attribute (and its token mapper) from Keycloak users. The app no longer reads it.
- Known gap until the notifications redesign (#44): ShellyLogger sends notifications without checking access, so a user whose access is revoked may still get pushes.
- Later, once nothing reads it: drop the `userAccess` table (in a separate migration).
