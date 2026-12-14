-- 004_m4_missions_airspace.sql: Mission command/ack tracking, dual-approver uniqueness, and Chennai airspace zones

ALTER TABLE drone_missions
  ADD COLUMN IF NOT EXISTS command_type VARCHAR(16) NOT NULL DEFAULT 'goto',
  ADD COLUMN IF NOT EXISTS altitude_m DOUBLE PRECISION NOT NULL DEFAULT 40,
  ADD COLUMN IF NOT EXISTS speed_mps DOUBLE PRECISION NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS pilot_in_command VARCHAR(120) NOT NULL DEFAULT 'Unassigned',
  ADD COLUMN IF NOT EXISTS last_command_id UUID,
  ADD COLUMN IF NOT EXISTS last_ack_status VARCHAR(32),
  ADD COLUMN IF NOT EXISTS last_ack_reason TEXT;

-- Prevent the same operator from providing two approvals on a dual-approval mission
CREATE UNIQUE INDEX IF NOT EXISTS idx_approvals_mission_operator
  ON approvals (mission_id, operator_id);

-- Reference airspace zones (Chennai demo dataset; replace with official Digital Sky feed for field ops)
INSERT INTO airspace_zones (id, jurisdiction, zone_type, authority, geom)
VALUES
  (
    'VOMM-RED-01',
    'tn-chennai',
    'red',
    'AAI Chennai Airport (Reference Demo Zone)',
    ST_GeogFromText('POLYGON((80.135 12.965, 80.205 12.965, 80.205 13.025, 80.135 13.025, 80.135 12.965))')
  ),
  (
    'TN-YELLOW-SECRETARIAT',
    'tn-chennai',
    'yellow',
    'Chennai Secretariat / Fort St. George (Reference Demo Zone)',
    ST_GeogFromText('POLYGON((80.278 13.074, 80.292 13.074, 80.292 13.086, 80.278 13.086, 80.278 13.074))')
  )
ON CONFLICT (id) DO NOTHING;
