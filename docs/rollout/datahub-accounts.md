# Production rollout: Datahub accounts

Steps to take Datahub accounts (#49) to production. Each metering point is fetched through the FingridDatahubLogger instance of its **Datahub account** (one person's Datahub login), instead of the single `DATAHUB_ENDPOINT`. Add steps here as #51–#53 need them.

## 1. Before you start

- Back up the production database.
- Write down the current `DATAHUB_ENDPOINT` value from the production environment. It becomes the first account's URL.
- Check that the commit you deploy includes `prisma/migrations/20261215000000_datahub_accounts`, `20261216000000_metering_point_reading_type` and `20261217000000_datahub_sync`.

Other services: FingridDatahubLogger reads only named columns of `meteringPoint`, so the new `datahubAccountId` column doesn't affect it. No other service uses `meteringPoint`.

## 2. Apply the migration

```
npx prisma migrate status
npx prisma migrate deploy
```

`migrate status` should list only `20261215000000_datahub_accounts`, `20261216000000_metering_point_reading_type` and `20261217000000_datahub_sync` as pending. The first adds the `datahubAccount` table and `meteringPoint."datahubAccountId"`; until step 3 links them, metering points are not fetched from Datahub. The second adds `meteringPoint."reading_type"`: `BN01` measured or `BN02` netted (only sites that also produce get netted readings). Existing points become `BN02`, which is what was fetched for them so far; new points default to `BN01`, and the metering point form changes it. The third adds `householdDatahubSync` (each household's automatic fetch schedule and status; no row means every 6 hours) and `datahubAccount."loginRequiredAt"`.

## 3. Create the first account and link the metering points

Replace the name and the URL (the old `DATAHUB_ENDPOINT`) below.

PowerShell (uses `DATABASE_URL`):

```powershell
(Get-Content prisma/scripts_manual/datahub_account.sql -Raw) -replace ":'account_name'", "'Miika'" -replace ":'endpoint'", "'http://datahub-logger:80'" | npx prisma db execute --stdin
```

With psql:

```
psql "$DATABASE_URL" -v account_name='Miika' -v endpoint='http://datahub-logger:80' -f prisma/scripts_manual/datahub_account.sql
```

Running it again with the same name only links metering points added since.

Check that no metering point is left unlinked (should return 0):

```sql
SELECT count(*) FROM "meteringPoint" WHERE "datahubAccountId" IS NULL;
```

## 3b. Check the consumption and production pages' metering points (#53)

The Kulutus and Tuotanto pages now show data by the household's metering points (AG01 consumption, AG02 production) instead of the old `WATTIVAHTI_CONSUMPTION` / `WATTIVAHTI_PRODUCTION` data sources. Every old WattiVahti source needs a metering point of the right type with the same code in the same household, or that household's pages go empty. This should return no rows:

```sql
SELECT w."accessId", w."type", w."householdId"
FROM "serviceAccess" w
WHERE w."type" IN ('WATTIVAHTI_CONSUMPTION', 'WATTIVAHTI_PRODUCTION')
  AND NOT EXISTS (
    SELECT 1
    FROM "serviceAccess" m
    JOIN "meteringPoint" p ON p.metering_point_ean = m."accessId"
    WHERE m."type" = 'METERING_POINT'
      AND m."householdId" = w."householdId"
      AND ltrim(substr(m."accessId", length(m."accessId") - 8, 8), '0') = w."accessId"
      AND p."type" = CASE w."type" WHEN 'WATTIVAHTI_CONSUMPTION' THEN 'AG01'::"accountingPointType" ELSE 'AG02'::"accountingPointType" END
  );
```

For a row it returns, add the metering point (Asetukset → Mittapaikat) in that household before deploying.

## 3c. Turn on the automatic fetch (#51)

The background fetch runs in the WebSocket server process and is off by default. Add to the production environment:

```
DATAHUB_SYNC=on
```

Every household then fetches its linked metering points on its own schedule (default every 6 hours; Asetukset → Kotitaloudet → the household → Datahub-haku). Each run fetches from 2 days back, or further back to the latest stored reading after an outage, or to the oldest reading in the last 31 days that isn't final yet (at most 3 months). A run whose fetches failed (logger down, expired login) is tried again after 30 minutes. Run it in one environment only: if dev and production share a logger, leave it off in dev.

## 4. Deploy the app

Deploy the new image. Then check:

- **Ylläpito → Datahub-tilit** lists the account with its metering points.
- **Asetukset → Mittapaikat** shows "Datahub-tili: <name>" on each metering point.
- **Kulutus** and **Tuotanto** show the same data as before, now under `/consumptions/datahub` and `/productions/datahub` (old `/wattivahti/` links redirect). With several consumption points in a household, a picker above the page chooses the point.
- The update button on a consumption page still fetches data.
- A minute after start, the WebSocket server logs `Datahub background sync started`, and after the first run `Datahub sync done: ...`. The household page's Datahub-haku section shows the time of the last run.

**Rollback:** redeploy the previous app version. It reads `DATAHUB_ENDPOINT`, so keep that in the environment until you're sure you won't roll back; the new version ignores it. The new table and column don't affect the old version.

## 5. A second person's Datahub login

1. Run another FingridDatahubLogger container from the same image, on its own port, with its own `cookies.txt` (InitialLogin as that person).
2. In **Ylläpito → Datahub-tilit**, add an account with the new container's URL.
3. Pick that account for the person's metering points in the list below it.

## 6. After the rollout

- Remove `DATAHUB_ENDPOINT` from the production environment once a rollback is no longer needed.
- WattiVahti is gone (#53): the app no longer reads `WATTIVAHTI_ENDPOINT`; remove it from the environment too.
- The old `WATTIVAHTI_CONSUMPTION` / `WATTIVAHTI_PRODUCTION` data sources are no longer used (the pages follow the metering points), but they still show on the household page. Once step 3b's check returned no rows and the pages look right, remove them (their resource grants go with them):

  ```sql
  BEGIN;
  -- The legacy "userAccess" rows reference them without a cascade.
  DELETE FROM "userAccess" WHERE "accessId" IN (
    SELECT "accessId" FROM "serviceAccess" WHERE "type" IN ('WATTIVAHTI_CONSUMPTION', 'WATTIVAHTI_PRODUCTION'));
  DELETE FROM "serviceAccess" WHERE "type" IN ('WATTIVAHTI_CONSUMPTION', 'WATTIVAHTI_PRODUCTION');
  COMMIT;
  ```
