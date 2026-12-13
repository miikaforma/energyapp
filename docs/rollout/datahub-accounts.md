# Production rollout: Datahub accounts

Steps to take Datahub accounts (#49) to production. Each metering point is fetched through the FingridDatahubLogger instance of its **Datahub account** (one person's Datahub login), instead of the single `DATAHUB_ENDPOINT`. Add steps here as #50–#52 add migrations.

## 1. Before you start

- Back up the production database.
- Write down the current `DATAHUB_ENDPOINT` value from the production environment. It becomes the first account's URL.
- Check that the commit you deploy includes `prisma/migrations/20261215000000_datahub_accounts`.

Other services: FingridDatahubLogger reads only named columns of `meteringPoint`, so the new `datahubAccountId` column doesn't affect it. No other service uses `meteringPoint`.

## 2. Apply the migration

```
npx prisma migrate status
npx prisma migrate deploy
```

`migrate status` should list only `20261215000000_datahub_accounts` as pending. The migration adds the `datahubAccount` table and `meteringPoint."datahubAccountId"`. Until step 3 links them, metering points are not fetched from Datahub.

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

## 4. Deploy the app

Deploy the new image. Then check:

- **Ylläpito → Datahub-tilit** lists the account with its metering points.
- **Asetukset → Mittapaikat** shows "Datahub-tili: <name>" on each metering point.
- The update button on a consumption page still fetches data.

**Rollback:** redeploy the previous app version. It reads `DATAHUB_ENDPOINT`, so keep that in the environment until you're sure you won't roll back; the new version ignores it. The new table and column don't affect the old version.

## 5. A second person's Datahub login

1. Run another FingridDatahubLogger container from the same image, on its own port, with its own `cookies.txt` (InitialLogin as that person).
2. In **Ylläpito → Datahub-tilit**, add an account with the new container's URL.
3. Pick that account for the person's metering points in the list below it.

## 6. After the rollout

- Remove `DATAHUB_ENDPOINT` from the production environment once a rollback is no longer needed.
