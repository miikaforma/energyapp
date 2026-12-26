# Data source check (#60)

energyapp's WS process checks every 5 minutes that each logger is still delivering data and tells instance admins
when one stops, with a daily reminder (for a week) and a push when the data returns. Ylläpito shows each source's
newest data and state.

| Source | Logger | Stale when |
|---|---|---|
| Ruuvi, Shelly, HomeWizard | RuuviIngestor, ShellyLogger, HomeWizardLogger | no new data in 15 min |
| MELCloud | MELCloudLogger | no new data in 30 min |
| Fingrid | FingridLogger | no new data in 2 h |
| Spot-hinnat | DayAheadPrices | today's prices missing, from 15:00 also tomorrow's |
| Aurinkovoimala | SofarKTLXLogger | no new data in 2 h, checked only 10–14 and only April–October; all year, no new data in 15 min while the last reading still showed production |

The inverter only wakes when the panels produce, so in winter (snow, dark days) it can be silent for over a week;
that's why the 2-hour rule applies only April–October. A normal day ends with the inverter reporting 0 W for a
while, so readings that stop while still showing production mean an outage at any time of year.

A source with no data in 30 days counts as not in use and isn't watched (spot prices always are).

## 1. Check that `.env` points at the right database

Point `DATABASE_URL` at **production** for the migration only, and back at your dev database afterwards.

## 2. Apply the migration

```powershell
npx prisma migrate status
npx prisma migrate deploy
```

`status` should list `20261227000000_data_source_status` as pending (plus `20261226000000_ruuvi_alerts` if the Ruuvi
alerts aren't deployed yet). It adds the `dataSourceStatus` table and the `DATA_SOURCE_STALE` event type. The
running app is not affected.

## 3. Environment

The check is on by default; `DATA_SOURCE_CHECK=off` turns it off, e.g. in a second environment that shares the
database (otherwise both would notify). Pushes need `NOTIFICATIONS` on, as before.

## 4. Deploy and check

Deploy the new energyapp image. The WS process logs at startup:

```
Data source check started (every 5 minutes)
```

The first check runs 2 minutes after startup. Then:

1. Open **Ylläpito**: the **Datalähteet** list should show every source in use as **OK**, with its newest data.
2. Turn on **Asetukset → Ilmoitukset → Ylläpito → Datalähde lakkaa päivittymästä** to get the pushes.

To test a push, stop one logger (e.g. `docker service scale <ruuvi service>=0`) for about 20 minutes: you should get
"Ruuvi-data ei päivity", and "Ruuvi-data palasi" a few minutes after scaling it back up.

## Rollback

Deploy the previous image; it doesn't read the new table. To remove it:

```sql
DELETE FROM "notificationEvent" WHERE type = 'DATA_SOURCE_STALE';
DELETE FROM "notificationPreference" WHERE type = 'DATA_SOURCE_STALE';
DROP TABLE "dataSourceStatus";
```

The enum value can't be removed from `notificationEventType` without recreating the type; it's harmless.
