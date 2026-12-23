SELECT
    time_bucket(INTERVAL '1 hour', time) AS time,
    MIN(issued_at) AS issued_at,
    AVG(power_w)::REAL AS power_w,
    (SUM(power_w) / 4000)::REAL AS energy_kwh,
    AVG(ghi)::REAL AS ghi,
    AVG(temperature)::REAL AS temperature,
    AVG(cloud_cover)::REAL AS cloud_cover
FROM pv_forecast_latest
GROUP BY 1
HAVING COUNT(*) = 4;
