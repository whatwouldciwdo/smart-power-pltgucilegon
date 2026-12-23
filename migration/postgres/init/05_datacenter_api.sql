-- =============================================================================
-- SmartPower v2 - Data Center External API Keys Schema
-- Stores SHA-256 hashes of read-only API keys for server-to-server telemetry pulls.
-- =============================================================================

SET timezone = 'Asia/Jakarta';

CREATE TABLE IF NOT EXISTS dc_api_keys (
    id              SERIAL PRIMARY KEY,
    name            VARCHAR(120) NOT NULL,
    key_prefix      VARCHAR(24)  NOT NULL,
    key_hash        VARCHAR(64)  NOT NULL UNIQUE,
    key_encrypted   TEXT,
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    request_count   BIGINT       NOT NULL DEFAULT 0,
    last_used_at    TIMESTAMPTZ,
    created_by      VARCHAR(64)  NOT NULL DEFAULT 'admin',
    created_at      TIMESTAMPTZ  NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_dc_api_keys_active ON dc_api_keys (is_active);

CREATE TABLE IF NOT EXISTS dc_api_settings (
    id              SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    require_api_key BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO dc_api_settings (id, require_api_key) VALUES (1, FALSE) ON CONFLICT (id) DO NOTHING;
