-- =============================================================================
-- SmartPower (PLTS Cilegon PGU) - PostgreSQL 17 Target Schema
-- Mapped 1:1 from audited production MariaDB `smartpower` (10.8.140.120):
--   - `user` (8 cols)
--   - 36 monthly `eMMYYYY` tables (43 cols: U1 & U2 existing grid meters)
--   - 16 monthly `fMMYYYY` tables (88 cols: DAMKAR, KOMPOS, WORKSHOP, ENGINEERING, ADMIN PLTS)
-- =============================================================================

SET timezone = 'Asia/Jakarta';

-- -----------------------------------------------------------------------------
-- 1. Users (migrated from MariaDB `smartpower.user`)
--    Supports lazy password upgrade: legacy plaintext can be verified once on
--    login and transparently upgraded to bcrypt/argon2 without forcing resets.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
    id                      SERIAL PRIMARY KEY,
    legacy_id               INTEGER UNIQUE,
    nama                    VARCHAR(255) NOT NULL,
    username                VARCHAR(255) NOT NULL UNIQUE,
    password_hash           VARCHAR(255) NOT NULL,
    password_is_legacy      BOOLEAN NOT NULL DEFAULT FALSE,
    level                   SMALLINT NOT NULL DEFAULT 7,
    level_label             VARCHAR(50) NOT NULL DEFAULT 'User',
    foto                    VARCHAR(200) NOT NULL DEFAULT '',
    last_msg                INTEGER NOT NULL DEFAULT 0,
    jabatan                 VARCHAR(50) NOT NULL DEFAULT '',
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON COLUMN users.level IS 'Legacy level codes: 2=Admin, 3=DH Produksi, 4=DH Engineering, 5=DH Packaging, 6=DH Utility, 7=User';

-- -----------------------------------------------------------------------------
-- 2. Buildings / Zones (replaces 6 duplicated FM/<zone>/ directories)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS buildings (
    id                      SERIAL PRIMARY KEY,
    slug                    VARCHAR(64) NOT NULL UNIQUE,
    name                    VARCHAR(120) NOT NULL,
    legacy_dir              VARCHAR(64) NOT NULL,
    image_path              VARCHAR(255),
    plts_capacity_kwp       DOUBLE PRECISION,
    display_order           SMALLINT NOT NULL DEFAULT 0,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 3. Meters (7 active power meters across 6 buildings)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS meters (
    code                    VARCHAR(32) PRIMARY KEY,  -- U1, U2, DAMKAR, KOMPOS, WORKSHOP, ENGINEERING, ADMIN
    building_id             INTEGER NOT NULL REFERENCES buildings(id) ON DELETE RESTRICT,
    name                    VARCHAR(120) NOT NULL,
    meter_type              VARCHAR(16) NOT NULL CHECK (meter_type IN ('existing', 'plts')),
    legacy_series           CHAR(1) NOT NULL CHECK (legacy_series IN ('e', 'f')),
    legacy_histori_id       VARCHAR(8),               -- u, u2, s1..s5
    legacy_dev_endpoints    TEXT[] NOT NULL DEFAULT '{}',
    installed_capacity_kwp  DOUBLE PRECISION,
    pv_string_count         SMALLINT NOT NULL DEFAULT 0,
    is_active               BOOLEAN NOT NULL DEFAULT TRUE,
    created_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- -----------------------------------------------------------------------------
-- 4. Time-Series Telemetry Readings (replaces 52 unindexed eMMYYYY & fMMYYYY tables)
--    1 row per (meter_code, recorded_at) with strongly typed DOUBLE PRECISION.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS meter_readings (
    id                      BIGSERIAL,
    meter_code              VARCHAR(32) NOT NULL REFERENCES meters(code) ON DELETE RESTRICT,
    recorded_at             TIMESTAMPTZ NOT NULL,
    legacy_id               BIGINT,
    source_table            VARCHAR(32) NOT NULL DEFAULT 'live',

    -- Energy & Power
    e_del                   DOUBLE PRECISION,  -- U1/U2:E_DEL (and Dev3..6 Redis E_DEL)
    kwh                     DOUBLE PRECISION,  -- PLTS *:KWH
    pwr                     DOUBLE PRECISION,  -- *:PWR (kW or W for ADMIN)
    e_del_acc               DOUBLE PRECISION,  -- U1/U2:E_DEL_ACC
    i_cap                   DOUBLE PRECISION,  -- U1/U2:I_CAP (%)

    -- Line-to-Line & Line-to-Neutral Voltages (Volt)
    v_rs                    DOUBLE PRECISION,
    v_st                    DOUBLE PRECISION,
    v_tr                    DOUBLE PRECISION,
    v_rn                    DOUBLE PRECISION,
    v_sn                    DOUBLE PRECISION,
    v_tn                    DOUBLE PRECISION,
    v_lavg                  DOUBLE PRECISION,

    -- Currents (Ampere) & Unbalance (%)
    i_r                     DOUBLE PRECISION,
    i_s                     DOUBLE PRECISION,
    i_t                     DOUBLE PRECISION,
    i_avg                   DOUBLE PRECISION,  -- U1/U2:I_AVG
    i_ub                    DOUBLE PRECISION,
    v_ubll                  DOUBLE PRECISION,
    v_ubln                  DOUBLE PRECISION,

    -- Frequency (Hz) & Panel Ambient Temperature (deg C)
    frq                     DOUBLE PRECISION,
    tamb1                   DOUBLE PRECISION,  -- U1/U2:Tamb1

    -- Extended Single/Import-Export Metrics (ADMIN meter)
    reactive_var            DOUBLE PRECISION,  -- ADMIN:VAR
    pf                      DOUBLE PRECISION,  -- ADMIN:PF
    imkwh                   DOUBLE PRECISION,  -- ADMIN:IMKWH
    exkwh                   DOUBLE PRECISION,  -- ADMIN:EXKWH
    tot_pwr_dmd             DOUBLE PRECISION,  -- ADMIN:TOT_PWR_DMD / ADMIN:TOT_PWR_DM
    kvar                    DOUBLE PRECISION,  -- ADMIN:KVAR
    imkvar                  DOUBLE PRECISION,  -- ADMIN:IMKVAR
    exkvar                  DOUBLE PRECISION,  -- ADMIN:EXKVAR

    -- PV String Currents (Ampere)
    ipv1                    DOUBLE PRECISION,
    ipv2                    DOUBLE PRECISION,
    ipv3                    DOUBLE PRECISION,
    ipv4                    DOUBLE PRECISION,
    ipv5                    DOUBLE PRECISION,
    ipv6                    DOUBLE PRECISION,

    -- Extensible bucket for raw Modbus registers (E1..E4) or future tags (ADMIN:A..F)
    raw_extra               JSONB NOT NULL DEFAULT '{}'::jsonb,

    PRIMARY KEY (meter_code, recorded_at)
);

-- Fast time-range queries globally and per-meter
CREATE INDEX IF NOT EXISTS idx_meter_readings_recorded_at
    ON meter_readings (recorded_at DESC);

CREATE INDEX IF NOT EXISTS idx_meter_readings_source_table
    ON meter_readings (source_table)
    WHERE source_table <> 'live';

-- -----------------------------------------------------------------------------
-- 5. Latest Snapshot Per Meter (replaces Redis polling / survives restarts)
--    Updated via UPSERT on every IoT POST (/Dev/Dev*.php) and daemon cycle.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS meter_latest (
    meter_code              VARCHAR(32) PRIMARY KEY REFERENCES meters(code) ON DELETE RESTRICT,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_payload_at         TIMESTAMPTZ,

    e_del                   DOUBLE PRECISION,
    kwh                     DOUBLE PRECISION,
    pwr                     DOUBLE PRECISION,
    e_del_acc               DOUBLE PRECISION,
    i_cap                   DOUBLE PRECISION,

    v_rs                    DOUBLE PRECISION,
    v_st                    DOUBLE PRECISION,
    v_tr                    DOUBLE PRECISION,
    v_rn                    DOUBLE PRECISION,
    v_sn                    DOUBLE PRECISION,
    v_tn                    DOUBLE PRECISION,
    v_lavg                  DOUBLE PRECISION,

    i_r                     DOUBLE PRECISION,
    i_s                     DOUBLE PRECISION,
    i_t                     DOUBLE PRECISION,
    i_avg                   DOUBLE PRECISION,
    i_ub                    DOUBLE PRECISION,
    v_ubll                  DOUBLE PRECISION,
    v_ubln                  DOUBLE PRECISION,

    frq                     DOUBLE PRECISION,
    tamb1                   DOUBLE PRECISION,

    reactive_var            DOUBLE PRECISION,
    pf                      DOUBLE PRECISION,
    imkwh                   DOUBLE PRECISION,
    exkwh                   DOUBLE PRECISION,
    tot_pwr_dmd             DOUBLE PRECISION,
    kvar                    DOUBLE PRECISION,
    imkvar                  DOUBLE PRECISION,
    exkvar                  DOUBLE PRECISION,

    ipv1                    DOUBLE PRECISION,
    ipv2                    DOUBLE PRECISION,
    ipv3                    DOUBLE PRECISION,
    ipv4                    DOUBLE PRECISION,
    ipv5                    DOUBLE PRECISION,
    ipv6                    DOUBLE PRECISION,

    raw_registers           JSONB NOT NULL DEFAULT '{}'::jsonb
);

-- -----------------------------------------------------------------------------
-- 6. ETL Migration Tracking (tracks MariaDB eMMYYYY/fMMYYYY -> Postgres copy)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS etl_migration_runs (
    id                      SERIAL PRIMARY KEY,
    source_database         VARCHAR(64) NOT NULL DEFAULT 'smartpower',
    source_table            VARCHAR(64) NOT NULL UNIQUE,
    series_type             VARCHAR(16) NOT NULL, -- 'user', 'e', 'f'
    rows_read               BIGINT NOT NULL DEFAULT 0,
    rows_inserted           BIGINT NOT NULL DEFAULT 0,
    rows_skipped            BIGINT NOT NULL DEFAULT 0,
    min_recorded_at         TIMESTAMPTZ,
    max_recorded_at         TIMESTAMPTZ,
    status                  VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'running', 'completed', 'failed')),
    error_message           TEXT,
    started_at              TIMESTAMPTZ,
    finished_at             TIMESTAMPTZ
);

-- -----------------------------------------------------------------------------
-- 7. Helper View: Dashboard Live Summary (replaces hardcoded f042024 in FM/tampil/)
-- -----------------------------------------------------------------------------
CREATE OR REPLACE VIEW v_dashboard_meters AS
SELECT
    b.slug AS building_slug,
    b.name AS building_name,
    b.display_order,
    m.code AS meter_code,
    m.name AS meter_name,
    m.meter_type,
    m.installed_capacity_kwp,
    l.updated_at,
    l.last_payload_at,
    COALESCE(l.kwh, l.e_del) AS energy_kwh,
    l.pwr,
    l.v_lavg,
    l.v_rn,
    l.i_avg,
    l.i_r,
    l.frq,
    l.tamb1,
    l.i_cap,
    CASE
        WHEN m.meter_type = 'plts' AND m.installed_capacity_kwp IS NOT NULL AND m.installed_capacity_kwp > 0 AND l.pwr IS NOT NULL
        THEN ROUND(((l.pwr / m.installed_capacity_kwp) * 100.0)::numeric, 2)
        ELSE NULL
    END AS effectiveness_pct
FROM meters m
JOIN buildings b ON b.id = m.building_id
LEFT JOIN meter_latest l ON l.meter_code = m.code
ORDER BY b.display_order, m.meter_type, m.code;
