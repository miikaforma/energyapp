-- Run in local
CREATE EXTENSION IF NOT EXISTS postgres_fdw;

CREATE SERVER prod_server
FOREIGN DATA WRAPPER postgres_fdw
OPTIONS (
  host 'host.docker.internal',
  port '16432',
  dbname 'electricity'
);

-- Run in production
CREATE USER remote_sync_reader WITH PASSWORD '<replaceWithYourPassword>';

GRANT CONNECT ON DATABASE electricity TO remote_sync_reader;
GRANT USAGE ON SCHEMA public TO remote_sync_reader;

GRANT SELECT ON TABLE public.electricity_observations TO remote_sync_reader;
GRANT SELECT ON TABLE public.energies TO remote_sync_reader;
GRANT SELECT ON TABLE public.ruuvi_measurements TO remote_sync_reader;
GRANT SELECT ON TABLE public.ruuvi_measurements_downsampled_5min TO remote_sync_reader;
GRANT SELECT ON TABLE public.ruuvi_measurements_downsampled_15min TO remote_sync_reader;
GRANT SELECT ON TABLE public.shelly_historical_consumption_data TO remote_sync_reader;
GRANT SELECT ON TABLE public.shelly_historical_data TO remote_sync_reader;
GRANT SELECT ON TABLE public.solarman_inverter_data TO remote_sync_reader;
GRANT SELECT ON TABLE public.homewizard_measurements TO remote_sync_reader;
GRANT SELECT ON TABLE public.cbase_pv_forecast TO remote_sync_reader;

-- Run in local
CREATE USER MAPPING FOR CURRENT_USER
SERVER prod_server
OPTIONS (
  user 'remote_sync_reader',
  password '<replaceWithYourPassword>'
);

CREATE SCHEMA IF NOT EXISTS prod_fdw;

IMPORT FOREIGN SCHEMA public
LIMIT TO (
  electricity_observations,
  energies,
  ruuvi_measurements,
  ruuvi_measurements_downsampled_5min,
  ruuvi_measurements_downsampled_15min,
  shelly_historical_consumption_data,
  shelly_historical_data,
  solarman_inverter_data,
  homewizard_measurements,
  cbase_pv_forecast
)
FROM SERVER prod_server
INTO prod_fdw;


-- Fetch 10,000 rows per round trip instead of the default 100: with many
-- rows (Ruuvi has ~300,000 a day) the round trips through the tunnel are what
-- makes a copy slow. Once per local database (SET instead of ADD to change it).
ALTER SERVER prod_server OPTIONS (ADD fetch_size '10000');

-- Import data from remote
-- Write the dates out as literals: only then does postgres_fdw send the filter
-- to production. now() or a subquery on a local table (like MAX(time) below)
-- isn't sent, so production streams the WHOLE table and it's filtered locally.
SET statement_timeout = 0;
INSERT INTO public.shelly_historical_data
SELECT *
FROM prod_fdw.shelly_historical_data
WHERE time >= '2026-03-01'
  AND time < '2026-03-19'
ON CONFLICT DO NOTHING;

SET statement_timeout = 0;
INSERT INTO public.shelly_historical_consumption_data
SELECT *
FROM prod_fdw.shelly_historical_consumption_data
WHERE time >= '2026-03-01'
  AND time < '2026-03-19'
ON CONFLICT DO NOTHING;

-- Incremental form: SLOW on big tables, because the MAX() subquery is local and
-- the whole remote table is fetched (see above). Prefer looking up MAX(time)
-- locally first and writing it into the query as a literal date.
INSERT INTO public.shelly_historical_data
SELECT *
FROM prod_fdw.shelly_historical_data p
WHERE p."time" > (
  SELECT COALESCE(MAX(l."time") - INTERVAL '1 day', '-infinity'::timestamptz)
  FROM public.shelly_historical_data l
)
ON CONFLICT ("time", "device_id") DO NOTHING;

-- Ruuvi raw readings are ~300,000 rows a day: a few days are enough for the
-- device list; the charts read the downsampled tables, copy more of those.
SET statement_timeout = 0;
INSERT INTO public.ruuvi_measurements
SELECT *
FROM prod_fdw.ruuvi_measurements
WHERE time >= '2026-04-01'
  AND time < '2026-04-07'
ON CONFLICT DO NOTHING;

SET statement_timeout = 0;
INSERT INTO public.ruuvi_measurements_downsampled_5min
SELECT *
FROM prod_fdw.ruuvi_measurements_downsampled_5min
WHERE time >= '2026-04-01'
  AND time < '2026-04-07'
ON CONFLICT DO NOTHING;

SET statement_timeout = 0;
INSERT INTO public.ruuvi_measurements_downsampled_15min
SELECT *
FROM prod_fdw.ruuvi_measurements_downsampled_15min
WHERE time >= '2026-04-01'
  AND time < '2026-04-07'
ON CONFLICT DO NOTHING;

-- Solarman inverter readings: a row every few minutes per device. Start from
-- the day after your newest local row (SELECT MAX(time) FROM
-- public.solarman_inverter_data) and write it in as a literal date.
SET statement_timeout = 0;
INSERT INTO public.solarman_inverter_data
SELECT *
FROM prod_fdw.solarman_inverter_data
WHERE time >= '2026-03-01'
ON CONFLICT (time, plant_id, device_id) DO NOTHING;

-- Cbase PV forecast: one row per hour, small enough to copy whole. Only the
-- missing hours are added; to also take newer forecasts for hours you already
-- have, use ON CONFLICT (time) DO UPDATE SET (...) = (EXCLUDED....) instead.
SET statement_timeout = 0;
INSERT INTO public.cbase_pv_forecast
SELECT *
FROM prod_fdw.cbase_pv_forecast
ON CONFLICT (time) DO NOTHING;

-- If adding a new table in the future

-- Run in production
GRANT SELECT ON TABLE public.new_table TO remote_sync_reader;

-- Run in local
IMPORT FOREIGN SCHEMA public
LIMIT TO (new_table)
FROM SERVER prod_server
INTO prod_fdw;

-- In case of schema changes in the future, you can drop and re-import the affected table:
-- Run in local
DROP FOREIGN TABLE IF EXISTS prod_fdw.shelly_historical_data;
IMPORT FOREIGN SCHEMA public
LIMIT TO (shelly_historical_data)
FROM SERVER prod_server
INTO prod_fdw;

-- When done: end this session (e.g. close the HeidiSQL tab). That closes the
-- connection to production; check there that nothing from this machine is
-- left idle (pg_stat_activity, client_addr).
