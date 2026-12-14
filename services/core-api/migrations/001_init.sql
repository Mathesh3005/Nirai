-- 001_init.sql: NIRAI Core PostgreSQL + PostGIS Schema (M1 Foundation)

CREATE EXTENSION IF NOT EXISTS postgis;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

DO $$ BEGIN
  CREATE TYPE user_role AS ENUM ('civilian', 'police', 'operator', 'supervisor', 'admin');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE case_status AS ENUM (
    'raised',
    'verifying',
    'unit_assigned',
    'drone_requested',
    'airborne',
    'on_scene',
    'resolved',
    'false_alarm'
  );
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE mission_status AS ENUM ('draft', 'approved', 'active', 'completed', 'aborted');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  jurisdiction VARCHAR(64) NOT NULL DEFAULT 'tn-chennai',
  phone_number VARCHAR(20) UNIQUE NOT NULL,
  display_name VARCHAR(120) NOT NULL,
  role user_role NOT NULL DEFAULT 'civilian',
  badge_id VARCHAR(64),
  police_id_verified BOOLEAN NOT NULL DEFAULT FALSE,
  totp_secret_enc TEXT,
  trusted_contacts JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS consents (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  policy_version VARCHAR(32) NOT NULL,
  proximity_opt_in BOOLEAN NOT NULL DEFAULT FALSE,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS officer_status (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  jurisdiction VARCHAR(64) NOT NULL DEFAULT 'tn-chennai',
  on_duty BOOLEAN NOT NULL DEFAULT FALSE,
  vehicle_label VARCHAR(80),
  current_location GEOGRAPHY(Point, 4326),
  last_heartbeat_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_officer_status_loc ON officer_status USING GIST (current_location);

CREATE TABLE IF NOT EXISTS cases (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  jurisdiction VARCHAR(64) NOT NULL DEFAULT 'tn-chennai',
  idempotency_key VARCHAR(128) UNIQUE,
  reporter_user_id UUID REFERENCES users(id),
  status case_status NOT NULL DEFAULT 'raised',
  trigger_location GEOGRAPHY(Point, 4326) NOT NULL,
  address_text TEXT,
  severity_score INT NOT NULL DEFAULT 3,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_cases_loc ON cases USING GIST (trigger_location);

-- Append-only hash-chained audit/case timeline
CREATE TABLE IF NOT EXISTS case_events (
  seq BIGSERIAL PRIMARY KEY,
  event_id UUID NOT NULL DEFAULT uuid_generate_v4(),
  case_id UUID REFERENCES cases(id) ON DELETE CASCADE,
  actor_user_id UUID REFERENCES users(id),
  action VARCHAR(80) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash CHAR(64) NOT NULL,
  entry_hash CHAR(64) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS drones (
  id VARCHAR(64) PRIMARY KEY,
  jurisdiction VARCHAR(64) NOT NULL DEFAULT 'tn-chennai',
  vehicle_type VARCHAR(32) NOT NULL,
  adapter_name VARCHAR(64) NOT NULL,
  public_key_pem TEXT NOT NULL,
  online BOOLEAN NOT NULL DEFAULT FALSE,
  last_position GEOGRAPHY(Point, 4326),
  last_telemetry_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS drone_missions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  jurisdiction VARCHAR(64) NOT NULL DEFAULT 'tn-chennai',
  case_id UUID REFERENCES cases(id),
  drone_id VARCHAR(64) NOT NULL REFERENCES drones(id),
  status mission_status NOT NULL DEFAULT 'draft',
  target_location GEOGRAPHY(Point, 4326) NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS approvals (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  mission_id UUID NOT NULL REFERENCES drone_missions(id) ON DELETE CASCADE,
  operator_id UUID NOT NULL REFERENCES users(id),
  airspace_weather_hash CHAR(64) NOT NULL,
  signature TEXT NOT NULL,
  public_key_id VARCHAR(64) NOT NULL,
  issued_at TIMESTAMPTZ NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS airspace_zones (
  id VARCHAR(64) PRIMARY KEY,
  jurisdiction VARCHAR(64) NOT NULL DEFAULT 'tn-chennai',
  zone_type VARCHAR(16) NOT NULL, -- red | yellow | green
  authority VARCHAR(120) NOT NULL,
  geom GEOGRAPHY(Polygon, 4326) NOT NULL,
  effective_from TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_airspace_zones_geom ON airspace_zones USING GIST (geom);

CREATE TABLE IF NOT EXISTS evidence (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  case_id UUID NOT NULL REFERENCES cases(id) ON DELETE CASCADE,
  uploaded_by VARCHAR(128) NOT NULL,
  sha256_hash CHAR(64) NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_key TEXT NOT NULL,
  captured_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS outbox_events (
  id BIGSERIAL PRIMARY KEY,
  topic VARCHAR(128) NOT NULL,
  payload JSONB NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  delivered_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
