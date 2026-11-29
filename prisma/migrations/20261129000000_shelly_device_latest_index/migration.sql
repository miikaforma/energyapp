CREATE INDEX "shelly_historical_data_device_time_idx"
ON "shelly_historical_data" ("device_id", "time" DESC);