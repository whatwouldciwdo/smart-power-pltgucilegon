-- =============================================================================
-- SmartPower v2 - Separated Sungrow iSolarCloud OpenAPI Schema
-- Intentionally isolated from legacy SmartPower tables (`buildings`, `meters`,
-- `meter_readings`, `meter_latest`).
-- =============================================================================

SET timezone = 'Asia/Jakarta';

CREATE TABLE IF NOT EXISTS isolar_config (
    id                  SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    app_name            VARCHAR(120) NOT NULL DEFAULT 'PLTS Cilegon gedung workshop',
    gateway_url         VARCHAR(255) NOT NULL DEFAULT 'https://gateway.isolarcloud.com.hk',
    appkey              VARCHAR(128) NOT NULL DEFAULT '',
    access_key          VARCHAR(128) NOT NULL DEFAULT '',
    cloud_id            VARCHAR(32)  NOT NULL DEFAULT '2', -- 2 = International (.com.hk)
    application_id      VARCHAR(64)  NOT NULL DEFAULT '',
    redirect_uri        VARCHAR(255) NOT NULL DEFAULT 'http://localhost:3001/api/isolar/oauth/callback',
    poll_interval_sec   INTEGER      NOT NULL DEFAULT 300 CHECK (poll_interval_sec >= 60),
    mqtt_enabled        BOOLEAN      NOT NULL DEFAULT FALSE,
    is_enabled          BOOLEAN      NOT NULL DEFAULT FALSE,
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO isolar_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS isolar_tokens (
    id                  SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    access_token        TEXT         NOT NULL DEFAULT '',
    refresh_token       TEXT         NOT NULL DEFAULT '',
    token_type          VARCHAR(32)  NOT NULL DEFAULT 'bearer',
    expires_at          TIMESTAMPTZ,
    refresh_expires_at  TIMESTAMPTZ,
    auth_ps_list        JSONB        NOT NULL DEFAULT '[]'::jsonb,
    auth_user           BIGINT,
    last_refreshed_at   TIMESTAMPTZ,
    last_error          TEXT,
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO isolar_tokens (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS isolar_plants (
    ps_id                   BIGINT PRIMARY KEY,
    ps_name                 VARCHAR(255) NOT NULL,
    ps_type                 INTEGER,
    online_status           SMALLINT,
    valid_flag              SMALLINT,
    grid_connection_status  SMALLINT,
    ps_fault_status         SMALLINT,
    connect_type            SMALLINT,
    ps_location             TEXT,
    latitude                DOUBLE PRECISION,
    longitude               DOUBLE PRECISION,
    install_date            VARCHAR(64),
    ps_current_time_zone    VARCHAR(64),
    raw_meta                JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS isolar_devices (
    ps_key                  VARCHAR(64) PRIMARY KEY,
    ps_id                   BIGINT NOT NULL REFERENCES isolar_plants(ps_id) ON DELETE CASCADE,
    uuid                    BIGINT,
    device_sn               VARCHAR(128) NOT NULL DEFAULT '',
    device_name             VARCHAR(255) NOT NULL DEFAULT '',
    device_type             INTEGER NOT NULL DEFAULT 1,
    type_name               VARCHAR(120),
    device_model_code       VARCHAR(120),
    dev_status              VARCHAR(16),
    dev_fault_status        SMALLINT,
    communication_dev_sn    VARCHAR(128),
    raw_meta                JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_isolar_devices_ps_id ON isolar_devices (ps_id);

CREATE TABLE IF NOT EXISTS isolar_plant_readings (
    ps_id               BIGINT NOT NULL REFERENCES isolar_plants(ps_id) ON DELETE CASCADE,
    recorded_at         TIMESTAMPTZ NOT NULL,
    source              VARCHAR(16) NOT NULL DEFAULT 'poll' CHECK (source IN ('poll', 'backfill')),
    power_w             DOUBLE PRECISION,   -- 83033 Plant Power (W)
    pv_active_power_w   DOUBLE PRECISION,   -- 83067 Total Active Power of PV (W)
    inverter_ac_power_w DOUBLE PRECISION,   -- 83002 Inverter AC Power (W)
    yield_today_wh      DOUBLE PRECISION,   -- 83022 Daily Yield of Plant (Wh)
    yield_total_wh      DOUBLE PRECISION,   -- 83024 Plant Total Yield (Wh)
    eq_hours            DOUBLE PRECISION,   -- 83025 Plant Equivalent Hours (h)
    pr_ratio            DOUBLE PRECISION,   -- 83023 Plant PR
    ambient_temp_c      DOUBLE PRECISION,   -- 83016 Plant Ambient Temp (C)
    module_temp_c       DOUBLE PRECISION,   -- 83017 Plant Module Temp (C)
    irradiance_wm2      DOUBLE PRECISION,   -- 83012 P-radiation-H (W/m2)
    raw_points          JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (ps_id, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_isolar_plant_readings_ts ON isolar_plant_readings (recorded_at DESC);

CREATE TABLE IF NOT EXISTS isolar_device_readings (
    ps_key              VARCHAR(64) NOT NULL REFERENCES isolar_devices(ps_key) ON DELETE CASCADE,
    recorded_at         TIMESTAMPTZ NOT NULL,
    source              VARCHAR(16) NOT NULL DEFAULT 'poll' CHECK (source IN ('poll', 'backfill', 'mqtt')),
    active_power_w      DOUBLE PRECISION,   -- 24 Total Active Power (W)
    dc_power_w          DOUBLE PRECISION,   -- 14 Total DC Power (W)
    reactive_var        DOUBLE PRECISION,   -- 25 Total Reactive Power (var)
    power_factor        DOUBLE PRECISION,   -- 26 Total Power Factor
    yield_today_wh      DOUBLE PRECISION,   -- 1 Yield Today (Wh)
    yield_total_wh      DOUBLE PRECISION,   -- 2 Total Yield (Wh)
    v_a                 DOUBLE PRECISION,   -- 18 Phase A Voltage (V)
    v_b                 DOUBLE PRECISION,   -- 19 Phase B Voltage (V)
    v_c                 DOUBLE PRECISION,   -- 20 Phase C Voltage (V)
    v_ab                DOUBLE PRECISION,   -- 15 A-B Line Voltage (V)
    v_bc                DOUBLE PRECISION,   -- 16 B-C Line Voltage (V)
    v_ca                DOUBLE PRECISION,   -- 17 C-A Line Voltage (V)
    i_a                 DOUBLE PRECISION,   -- 21 Phase A Current (A)
    i_b                 DOUBLE PRECISION,   -- 22 Phase B Current (A)
    i_c                 DOUBLE PRECISION,   -- 23 Phase C Current (A)
    freq_hz             DOUBLE PRECISION,   -- 27 Grid Frequency (Hz)
    internal_temp_c     DOUBLE PRECISION,   -- 4 Internal Air Temperature (C)
    mppt_points         JSONB NOT NULL DEFAULT '{}'::jsonb,
    raw_points          JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (ps_key, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_isolar_device_readings_ts ON isolar_device_readings (recorded_at DESC);

CREATE TABLE IF NOT EXISTS isolar_latest_plant (
    ps_id               BIGINT PRIMARY KEY REFERENCES isolar_plants(ps_id) ON DELETE CASCADE,
    recorded_at         TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    power_w             DOUBLE PRECISION,
    pv_active_power_w   DOUBLE PRECISION,
    inverter_ac_power_w DOUBLE PRECISION,
    yield_today_wh      DOUBLE PRECISION,
    yield_total_wh      DOUBLE PRECISION,
    eq_hours            DOUBLE PRECISION,
    pr_ratio            DOUBLE PRECISION,
    ambient_temp_c      DOUBLE PRECISION,
    module_temp_c       DOUBLE PRECISION,
    irradiance_wm2      DOUBLE PRECISION,
    raw_points          JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS isolar_latest_device (
    ps_key              VARCHAR(64) PRIMARY KEY REFERENCES isolar_devices(ps_key) ON DELETE CASCADE,
    recorded_at         TIMESTAMPTZ,
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    dev_status          VARCHAR(16),
    dev_fault_status    SMALLINT,
    active_power_w      DOUBLE PRECISION,
    dc_power_w          DOUBLE PRECISION,
    reactive_var        DOUBLE PRECISION,
    power_factor        DOUBLE PRECISION,
    yield_today_wh      DOUBLE PRECISION,
    yield_total_wh      DOUBLE PRECISION,
    v_a                 DOUBLE PRECISION,
    v_b                 DOUBLE PRECISION,
    v_c                 DOUBLE PRECISION,
    v_ab                DOUBLE PRECISION,
    v_bc                DOUBLE PRECISION,
    v_ca                DOUBLE PRECISION,
    i_a                 DOUBLE PRECISION,
    i_b                 DOUBLE PRECISION,
    i_c                 DOUBLE PRECISION,
    freq_hz             DOUBLE PRECISION,
    internal_temp_c     DOUBLE PRECISION,
    mppt_points         JSONB NOT NULL DEFAULT '{}'::jsonb,
    raw_points          JSONB NOT NULL DEFAULT '{}'::jsonb
);
