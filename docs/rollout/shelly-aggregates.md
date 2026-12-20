# Shelly hourly aggregates (#59)

The Shelly device and group pages read hourly continuous aggregates for the hour, day, month and year views instead of every minute row. Measured on two years of minute data for 13 devices: a year view went from about 1.5 s to 30 ms, all years from about 2 s to 40 ms. The 15-minute view still reads the minute rows (a day is small).

## 1. Check that `.env` points at the right database

Production already has the migrations up to `20261221000000_datahub_login_notice` once the notifications rollout is done.

## 2. Apply the migration

```powershell
npx prisma migrate status
npx prisma migrate deploy
```

`20261222000000_shelly_hourly_aggregates` creates `shelly_data_pt1h` and `shelly_consumption_pt1h` empty, with refresh policies every 15 minutes. The first policy run fills all history in the background (on the test data, 13.6 million rows took under a minute per view). Until it has run, the pages read the raw rows as before, so they work but are as slow as now.

## 3. Check

After about 15 minutes, both views should have rows:

```powershell
"SELECT c.view_name, s.last_run_status, s.last_run_duration, s.next_start FROM timescaledb_information.continuous_aggregates c JOIN timescaledb_information.jobs j ON j.hypertable_schema = c.materialization_hypertable_schema AND j.hypertable_name = c.materialization_hypertable_name JOIN timescaledb_information.job_stats s ON s.job_id = j.job_id WHERE c.view_name IN ('shelly_data_pt1h', 'shelly_consumption_pt1h');" | npx prisma db execute --stdin
```

`prisma db execute` doesn't print rows; run the same query in HeidiSQL to see them. `last_run_status` should be `Success` for both. Then open a Shelly device page on the year view: it should load in well under a second.

## Rollback

The old app version doesn't read the views, so it works with them in place. To remove them:

```sql
DROP MATERIALIZED VIEW shelly_data_pt1h;
DROP MATERIALIZED VIEW shelly_consumption_pt1h;
```
