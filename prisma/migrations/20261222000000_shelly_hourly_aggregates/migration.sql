-- Hourly Shelly aggregates (#59): the day, month and year views sum these
-- instead of every minute row (a year of one device is ~525,000 rows).
--
-- Created WITH NO DATA so the migration runs inside Prisma's transaction; the
-- refresh policy fills the history in the background on its first run, and
-- until then (and for the latest hour) real-time aggregation reads the raw rows.
-- Hours are UTC buckets: Europe/Helsinki is a whole-hour offset, so they line
-- up with local hours, and the app groups them into local days, months, years.

CREATE MATERIALIZED VIEW shelly_data_pt1h
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    device_id,
    time_bucket(INTERVAL '1 hour', time) AS bucket,
    COUNT(*) AS samples,
    AVG(apower) AS avg_apower,
    AVG(voltage) AS avg_voltage,
    AVG(current) AS avg_current,
    AVG(freq) AS avg_freq,
    AVG(temperature_c) AS avg_temperature_c,
    AVG(temperature_f) AS avg_temperature_f
FROM shelly_historical_data
GROUP BY device_id, bucket
WITH NO DATA;

CREATE MATERIALIZED VIEW shelly_consumption_pt1h
WITH (timescaledb.continuous, timescaledb.materialized_only = false) AS
SELECT
    device_id,
    time_bucket(INTERVAL '1 hour', time) AS bucket,
    SUM(energy_mw) AS energy_mw
FROM shelly_historical_consumption_data
GROUP BY device_id, bucket
WITH NO DATA;

-- start_offset NULL: the first run materializes all history; later runs only
-- redo hours whose raw rows changed.
SELECT add_continuous_aggregate_policy('shelly_data_pt1h',
    start_offset => NULL, end_offset => INTERVAL '1 hour', schedule_interval => INTERVAL '15 minutes');
SELECT add_continuous_aggregate_policy('shelly_consumption_pt1h',
    start_offset => NULL, end_offset => INTERVAL '1 hour', schedule_interval => INTERVAL '15 minutes');
