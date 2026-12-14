import crypto from 'node:crypto';
import pg from 'pg';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to run dev seed script in production.');
  process.exit(1);
}

const DATABASE_URL =
  process.env.DATABASE_URL || 'postgres://nirai:nirai_local_dev@localhost:5432/nirai';
const EMAIL = process.env.DEV_ADMIN_EMAIL || 'admin@nirai.local';
const PHONE = process.env.DEV_ADMIN_PHONE || '+919000000001';
const PASSWORD = process.env.DEV_ADMIN_PASSWORD || crypto.randomBytes(9).toString('base64url');
const TOTP_SECRET = process.env.DEV_ADMIN_TOTP_SECRET || 'JBSWY3DPEHPK3PXP';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function decodeBase32(secret) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const cleaned = secret.replace(/=+$/g, '').replace(/\s+/g, '').toUpperCase();
  let bits = '';
  for (const ch of cleaned) {
    const idx = alphabet.indexOf(ch);
    if (idx === -1) throw new Error('Invalid base32 character');
    bits += idx.toString(2).padStart(5, '0');
  }
  const bytes = [];
  for (let i = 0; i + 8 <= bits.length; i += 8) {
    bytes.push(Number.parseInt(bits.slice(i, i + 8), 2));
  }
  return Buffer.from(bytes);
}

function generateTotp(secret) {
  const key = decodeBase32(secret);
  const counter = Math.floor(Date.now() / 1000 / 30);
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const binary =
    ((hmac[offset] & 0x7f) << 24) |
    ((hmac[offset + 1] & 0xff) << 16) |
    ((hmac[offset + 2] & 0xff) << 8) |
    (hmac[offset + 3] & 0xff);
  return (binary % 1_000_000).toString().padStart(6, '0');
}

const pool = new pg.Pool({ connectionString: DATABASE_URL });
try {
  const passwordHash = hashPassword(PASSWORD);
  await pool.query(
    `INSERT INTO users (jurisdiction, phone_number, email, display_name, role, badge_id, police_id_verified, password_hash, totp_secret_enc)
     VALUES ('tn-chennai', $1, $2, 'Control Room Admin', 'admin', 'TNP-ADM-1', TRUE, $3, $4)
     ON CONFLICT (phone_number) DO UPDATE
     SET email = EXCLUDED.email,
         role = 'admin',
         police_id_verified = TRUE,
         password_hash = EXCLUDED.password_hash,
         totp_secret_enc = EXCLUDED.totp_secret_enc,
         updated_at = NOW()`,
    [PHONE, EMAIL, passwordHash, TOTP_SECRET]
  );

  console.log('=== NIRAI Local Dev Admin Account Seeded ===');
  console.log(`Email:       ${EMAIL}`);
  console.log(`Password:    ${PASSWORD}`);
  console.log(`TOTP Secret: ${TOTP_SECRET}`);
  console.log(`Current OTP: ${generateTotp(TOTP_SECRET)} (rotates every 30s)`);
} finally {
  await pool.end();
}
