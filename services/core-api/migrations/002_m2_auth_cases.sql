-- 002_m2_auth_cases.sql: M2 Auth OTP challenges, operator credentials, and case assignment columns

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email VARCHAR(160) UNIQUE,
  ADD COLUMN IF NOT EXISTS password_hash TEXT;

CREATE TABLE IF NOT EXISTS otp_challenges (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  phone_number VARCHAR(20) NOT NULL,
  code_hash CHAR(64) NOT NULL,
  attempts INT NOT NULL DEFAULT 0,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_otp_challenges_phone ON otp_challenges (phone_number, created_at DESC);

ALTER TABLE cases
  ADD COLUMN IF NOT EXISTS reporter_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS reporter_phone VARCHAR(20),
  ADD COLUMN IF NOT EXISTS assigned_officer_id UUID REFERENCES users(id),
  ADD COLUMN IF NOT EXISTS assigned_officer_name VARCHAR(120),
  ADD COLUMN IF NOT EXISTS eta_seconds INT,
  ADD COLUMN IF NOT EXISTS verification_notes TEXT,
  ADD COLUMN IF NOT EXISTS cancelled_by VARCHAR(64);
