# Ruuvi alerts (#63–#65)

Each user can set their own alerts per Ruuvi sensor: no new readings, low battery, and lower/upper limits for
temperature, humidity, CO₂ and PM2.5. The check runs every minute in the WS process and sends the pushes through the
notification sender.

## 1. Check that `.env` points at the right database

Point `DATABASE_URL` at **production** for the migration only, and back at your dev database afterwards.

## 2. Apply the migration

```powershell
npx prisma migrate status
npx prisma migrate deploy
```

`status` should list only `20261226000000_ruuvi_alerts` as pending. It adds the `ruuviAlertRule` table, five
notification event types and a `userId` column on `notificationEvent`. The running app is not affected.

## 3. Environment

The check is on by default. `RUUVI_ALERTS=off` turns it off, e.g. in a second environment that shares the database
(otherwise both would send every alert). Pushes also need `NOTIFICATIONS` on, as before.

## 4. Deploy and check

Deploy the new energyapp image. The WS process logs at startup:

```
Ruuvi alert check started (every minute)
```

Open a Ruuvi sensor (Tilastot → Ruuvi → a sensor), press the bell in the header and add a rule, e.g. an upper
temperature limit just under the current value. Within about 6 minutes the push should arrive, the header should show
a red badge, and the WS log a line like `Ruuvi alerts: 1 started, 0 ended, 1 notifications`. Remove the test rule
afterwards.

## Rollback

Deploy the previous image. It doesn't read the new table or column, and the new event types are only written by the
new version. To remove everything (rules are lost):

```sql
DELETE FROM "notificationEvent" WHERE type::text LIKE 'RUUVI_%';
ALTER TABLE "notificationEvent" DROP COLUMN "userId";
DROP TABLE "ruuviAlertRule";
DROP TYPE "ruuviAlertMetric";
```

The enum values can't be removed from `notificationEventType` without recreating the type; they're harmless.
