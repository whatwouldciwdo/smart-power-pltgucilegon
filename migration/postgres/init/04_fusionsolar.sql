-- =============================================================================
-- SmartPower v2 - Separated Huawei FusionSolar Northbound OpenAPI Schema
-- Intentionally isolated from legacy SmartPower tables and Sungrow iSolarCloud.
-- =============================================================================

SET timezone = 'Asia/Jakarta';

CREATE TABLE IF NOT EXISTS fusionsolar_config (
    id                  SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    app_name            VARCHAR(120) NOT NULL DEFAULT 'pltgucilegon (Huawei FusionSolar)',
    base_url            VARCHAR(255) NOT NULL DEFAULT 'https://intl.fusionsolar.huawei.com',
    username            VARCHAR(128) NOT NULL DEFAULT 'smartpower_pltgucilegon',
    system_code         VARCHAR(255) NOT NULL DEFAULT '',
    poll_interval_sec   INTEGER      NOT NULL DEFAULT 300 CHECK (poll_interval_sec >= 120),
    is_enabled          BOOLEAN      NOT NULL DEFAULT FALSE,
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO fusionsolar_config (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS fusionsolar_sessions (
    id                  SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    xsrf_token          TEXT         NOT NULL DEFAULT '',
    cookie_header       TEXT         NOT NULL DEFAULT '',
    resolved_base_url   VARCHAR(255) NOT NULL DEFAULT '',
    expires_at          TIMESTAMPTZ,
    last_login_at       TIMESTAMPTZ,
    last_error          TEXT,
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

INSERT INTO fusionsolar_sessions (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS fusionsolar_stations (
    station_code            VARCHAR(128) PRIMARY KEY,
    station_name            VARCHAR(255) NOT NULL,
    station_addr            TEXT,
    capacity_kwp            DOUBLE PRECISION,
    contact_person          VARCHAR(128),
    grid_connection_date    VARCHAR(64),
    aid_type                INTEGER,
    build_state             VARCHAR(64),
    raw_meta                JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fusionsolar_devices (
    dev_id                  VARCHAR(64) PRIMARY KEY,
    station_code            VARCHAR(128) NOT NULL REFERENCES fusionsolar_stations(station_code) ON DELETE CASCADE,
    dev_name                VARCHAR(255) NOT NULL DEFAULT '',
    dev_type_id             INTEGER NOT NULL DEFAULT 1,
    esn_code                VARCHAR(128) NOT NULL DEFAULT '',
    inv_type                VARCHAR(128),
    software_version        VARCHAR(128),
    raw_meta                JSONB NOT NULL DEFAULT '{}'::jsonb,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_fusionsolar_devices_station ON fusionsolar_devices (station_code);

CREATE TABLE IF NOT EXISTS fusionsolar_station_readings (
    station_code            VARCHAR(128) NOT NULL REFERENCES fusionsolar_stations(station_code) ON DELETE CASCADE,
    recorded_at             TIMESTAMPTZ NOT NULL,
    source                  VARCHAR(16) NOT NULL DEFAULT 'poll' CHECK (source IN ('poll', 'backfill')),
    active_power_kw         DOUBLE PRECISION,
    day_power_kwh           DOUBLE PRECISION,
    month_power_kwh         DOUBLE PRECISION,
    total_power_kwh         DOUBLE PRECISION,
    day_income              DOUBLE PRECISION,
    total_income            DOUBLE PRECISION,
    real_health_state       SMALLINT,
    reduction_total_co2     DOUBLE PRECISION,
    reduction_total_coal    DOUBLE PRECISION,
    reduction_total_tree    DOUBLE PRECISION,
    raw_points              JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (station_code, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_fusionsolar_station_readings_ts ON fusionsolar_station_readings (recorded_at DESC);

CREATE TABLE IF NOT EXISTS fusionsolar_device_readings (
    dev_id                  VARCHAR(64) NOT NULL REFERENCES fusionsolar_devices(dev_id) ON DELETE CASCADE,
    recorded_at             TIMESTAMPTZ NOT NULL,
    source                  VARCHAR(16) NOT NULL DEFAULT 'poll' CHECK (source IN ('poll', 'backfill')),
    inverter_state          INTEGER,
    active_power_kw         DOUBLE PRECISION,
    mppt_power_kw           DOUBLE PRECISION,
    reactive_power_kvar     DOUBLE PRECISION,
    power_factor            DOUBLE PRECISION,
    efficiency_pct          DOUBLE PRECISION,
    day_cap_kwh             DOUBLE PRECISION,
    total_cap_kwh           DOUBLE PRECISION,
    v_a                     DOUBLE PRECISION,
    v_b                     DOUBLE PRECISION,
    v_c                     DOUBLE PRECISION,
    v_ab                    DOUBLE PRECISION,
    v_bc                    DOUBLE PRECISION,
    v_ca                    DOUBLE PRECISION,
    i_a                     DOUBLE PRECISION,
    i_b                     DOUBLE PRECISION,
    i_c                     DOUBLE PRECISION,
    freq_hz                 DOUBLE PRECISION,
    temperature_c           DOUBLE PRECISION,
    pv_strings              JSONB NOT NULL DEFAULT '{}'::jsonb,
    raw_points              JSONB NOT NULL DEFAULT '{}'::jsonb,
    PRIMARY KEY (dev_id, recorded_at)
);

CREATE INDEX IF NOT EXISTS idx_fusionsolar_device_readings_ts ON fusionsolar_device_readings (recorded_at DESC);

CREATE TABLE IF NOT EXISTS fusionsolar_latest_station (
    station_code            VARCHAR(128) PRIMARY KEY REFERENCES fusionsolar_stations(station_code) ON DELETE CASCADE,
    recorded_at             TIMESTAMPTZ,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    active_power_kw         DOUBLE PRECISION,
    day_power_kwh           DOUBLE PRECISION,
    month_power_kwh         DOUBLE PRECISION,
    total_power_kwh         DOUBLE PRECISION,
    day_income              DOUBLE PRECISION,
    total_income            DOUBLE PRECISION,
    real_health_state       SMALLINT,
    reduction_total_co2     DOUBLE PRECISION,
    reduction_total_coal    DOUBLE PRECISION,
    reduction_total_tree    DOUBLE PRECISION,
    raw_points              JSONB NOT NULL DEFAULT '{}'::jsonb
);

CREATE TABLE IF NOT EXISTS fusionsolar_latest_device (
    dev_id                  VARCHAR(64) PRIMARY KEY REFERENCES fusionsolar_devices(dev_id) ON DELETE CASCADE,
    recorded_at             TIMESTAMPTZ,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    inverter_state          INTEGER,
    active_power_kw         DOUBLE PRECISION,
    mppt_power_kw           DOUBLE PRECISION,
    reactive_power_kvar     DOUBLE PRECISION,
    power_factor            DOUBLE PRECISION,
    efficiency_pct          DOUBLE PRECISION,
    day_cap_kwh             DOUBLE PRECISION,
    total_cap_kwh           DOUBLE PRECISION,
    v_a                     DOUBLE PRECISION,
    v_b                     DOUBLE PRECISION,
    v_c                     DOUBLE PRECISION,
    v_ab                    DOUBLE PRECISION,
    v_bc                    DOUBLE PRECISION,
    v_ca                    DOUBLE PRECISION,
    i_a                     DOUBLE PRECISION,
    i_b                     DOUBLE PRECISION,
    i_c                     DOUBLE PRECISION,
    freq_hz                 DOUBLE PRECISION,
    temperature_c           DOUBLE PRECISION,
    pv_strings              JSONB NOT NULL DEFAULT '{}'::jsonb,
    raw_points              JSONB NOT NULL DEFAULT '{}'::jsonb
);
