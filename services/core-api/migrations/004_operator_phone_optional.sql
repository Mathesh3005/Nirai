-- Operator/admin accounts authenticate with email/password and are not phone identities.
-- Keep civilian phone uniqueness while allowing NULL for staff accounts.
ALTER TABLE users ALTER COLUMN phone_number DROP NOT NULL;
