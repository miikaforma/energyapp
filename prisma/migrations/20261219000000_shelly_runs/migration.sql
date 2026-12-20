-- Shelly runs and device settings (#55, part of #44).

-- Logger tables that ShellyLogger's own script added but energyapp's migrations
-- never did (production has them already, hence IF NOT EXISTS).
ALTER TABLE shelly_device_state
    ADD COLUMN IF NOT EXISTS is_output_on BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS output_changed_at TIMESTAMP WITH TIME ZONE NULL;
CREATE INDEX IF NOT EXISTS shelly_device_state_is_output_on_idx ON shelly_device_state (is_output_on);

CREATE TABLE IF NOT EXISTS shelly_device_output_event (
    id BIGSERIAL PRIMARY KEY,
    device_id TEXT NOT NULL,
    is_output_on BOOLEAN NOT NULL,
    changed_at TIMESTAMP WITH TIME ZONE NOT NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS shelly_device_output_event_device_id_idx ON shelly_device_output_event (device_id, changed_at DESC);

-- CreateTable: one row per run of consumption, for a device or a group
-- (a group runs while any of its devices does). Written by ShellyLogger;
-- ShellyLogger/Migrations/03_shelly_runs.sql creates the same table for a
-- logger used without energyapp.
CREATE TABLE IF NOT EXISTS shelly_run (
    id BIGSERIAL PRIMARY KEY,
    device_id TEXT NULL,
    group_key TEXT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    ended_at TIMESTAMP WITH TIME ZONE NULL,
    start_power_w DOUBLE PRECISION NULL,
    peak_power_w DOUBLE PRECISION NULL,
    -- Energy counter (Wh) of the device at the start, or of each device of a group.
    start_energy_wh DOUBLE PRECISION NULL,
    start_energy_by_device JSONB NULL,
    energy_wh DOUBLE PRECISION NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    CONSTRAINT shelly_run_target_check CHECK ((device_id IS NULL) <> (group_key IS NULL))
);
CREATE INDEX IF NOT EXISTS shelly_run_device_idx ON shelly_run (device_id, started_at DESC) WHERE device_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS shelly_run_group_idx ON shelly_run (group_key, started_at DESC) WHERE group_key IS NOT NULL;

-- CreateTable: per-device settings, edited by the household's OWNER/ADMIN (#56)
-- and read by ShellyLogger. NULL means the logger's configured default.
CREATE TABLE "shellyDeviceSettings" (
    "deviceId" TEXT NOT NULL,
    "powerThresholdW" DOUBLE PRECISION,
    "offlineDelaySeconds" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shellyDeviceSettings_pkey" PRIMARY KEY ("deviceId")
);

-- Data: keep the highest power threshold and offline delay users had set
-- per device in their old notification preferences.
INSERT INTO "shellyDeviceSettings" ("deviceId", "powerThresholdW", "offlineDelaySeconds")
SELECT device_id, max(power_threshold_w), max(offline_delay_seconds)
FROM user_shelly_notification_preference
WHERE device_id IS NOT NULL AND enabled
  AND (power_threshold_w IS NOT NULL OR offline_delay_seconds IS NOT NULL)
GROUP BY device_id;
