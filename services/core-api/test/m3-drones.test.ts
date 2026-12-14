import crypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { InMemoryRepository } from '../src/repos/inMemoryRepo.js';
import { createDroneIngestor } from '../src/mqtt/droneIngestor.js';
import { loadOrGenerateApprovalKeyPair } from '../src/security/approvalKeys.js';
import { generateTotpCode, hashPassword } from '../src/security/crypto.js';

const TEST_SECRET = 'test-only-jwt-secret-minimum-32-characters-long';
const ADMIN_TOTP_SECRET = 'NB2W45DFOIZA====';

describe('M3 Drone Enrollment & Telemetry Ingestion', () => {
  let repo: InMemoryRepository;
  let app: ReturnType<typeof createApp>;
  let broadcasts: Array<{ type: string; payload: unknown }>;
  const adminId = crypto.randomUUID();

  beforeEach(() => {
    repo = new InMemoryRepository();
    broadcasts = [];

    repo.seedUser({
      id: adminId,
      jurisdiction: 'tn-chennai',
      phone: '+919000000001',
      email: 'admin@nirai.local',
      displayName: 'Control Room Admin',
      role: 'admin',
      badgeId: 'TNP-ADM-1',
      policeIdVerified: true,
      passwordHash: hashPassword('StrongAdminPass!2026'),
      totpSecret: ADMIN_TOTP_SECRET
    });

    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4100',
      DATABASE_URL: 'postgres://nirai:test@localhost:5432/nirai',
      JWT_SECRET: TEST_SECRET,
      JURISDICTION: 'tn-chennai'
    });

    const keys = loadOrGenerateApprovalKeyPair({ NODE_ENV: 'test' });
    app = createApp(
      config,
      {
        repo,
        async checkReady() {
          return { postgres: true, postgis: true };
        }
      },
      (type, payload) => broadcasts.push({ type, payload }),
      keys
    );
  });

  async function loginAdmin() {
    const res = await request(app).post('/v1/auth/operator/login').send({
      email: 'admin@nirai.local',
      password: 'StrongAdminPass!2026',
      totpCode: generateTotpCode(ADMIN_TOTP_SECRET)
    });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it('requires admin/supervisor for enrollment and makes enrollment tokens single-use', async () => {
    const unauth = await request(app).post('/v1/drones/enroll').send({ droneId: 'drone-sim-01' });
    expect(unauth.status).toBe(401);

    const adminToken = await loginAdmin();
    const enrollRes = await request(app)
      .post('/v1/drones/enroll')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ droneId: 'drone-sim-01', vehicleType: 'sim' });
    expect(enrollRes.status).toBe(201);
    expect(enrollRes.body.enrollmentToken).toBeTruthy();

    const { publicKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });

    const complete = await request(app).post('/v1/drones/enroll/complete').send({
      enrollmentToken: enrollRes.body.enrollmentToken,
      dronePublicKeyPem: publicKey,
      adapterName: 'nirai-sim-python',
      adapterVersion: '1.0.0'
    });
    expect(complete.status).toBe(200);
    expect(complete.body.droneId).toBe('drone-sim-01');
    expect(complete.body.corePublicKeyPem).toContain('BEGIN PUBLIC KEY');

    // Token replay must fail
    const replay = await request(app).post('/v1/drones/enroll/complete').send({
      enrollmentToken: enrollRes.body.enrollmentToken,
      dronePublicKeyPem: publicKey
    });
    expect(replay.status).toBe(401);
  });

  it('validates MQTT contract payloads, updates fleet state, and rejects bad telemetry', async () => {
    const adminToken = await loginAdmin();
    const enrollRes = await request(app)
      .post('/v1/drones/enroll')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ droneId: 'drone-sim-01', vehicleType: 'sim' });

    const { publicKey } = crypto.generateKeyPairSync('ed25519', {
      publicKeyEncoding: { type: 'spki', format: 'pem' },
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
    });
    await request(app).post('/v1/drones/enroll/complete').send({
      enrollmentToken: enrollRes.body.enrollmentToken,
      dronePublicKeyPem: publicKey,
      adapterName: 'nirai-sim-python',
      adapterVersion: '1.0.0'
    });

    const ingestor = createDroneIngestor(repo, (t, p) => broadcasts.push({ type: t, payload: p }));

    const caps = await ingestor.ingest('nirai/v1/tn-chennai/drones/drone-sim-01/capabilities', {
      schema_version: '1.0',
      drone_id: 'drone-sim-01',
      jurisdiction: 'tn-chennai',
      timestamp: '2026-12-12T10:00:00Z',
      vehicle_type: 'sim',
      adapter_name: 'nirai-sim-python',
      adapter_version: '1.0.0',
      supported_commands: ['goto', 'return', 'land', 'abort'],
      limits: { max_speed_mps: 15, max_altitude_m: 120 },
      camera: { present: true, gimbal_present: false, stream_protocols: ['rtsp'] }
    });
    expect(caps.accepted).toBe(true);

    const telem = await ingestor.ingest('nirai/v1/tn-chennai/drones/drone-sim-01/telemetry', {
      schema_version: '1.0',
      drone_id: 'drone-sim-01',
      jurisdiction: 'tn-chennai',
      timestamp: '2026-12-12T10:00:01Z',
      seq: 1,
      position: { lat: 13.085, lng: 80.275, source: 'sim' },
      height_agl_m: 40,
      heading_deg: 90,
      ground_speed_mps: 10,
      battery_pct: 91,
      gps_fix: '3d',
      gps_accuracy_m: 1.0,
      link_quality_pct: 99,
      flight_state: 'enroute'
    });
    expect(telem.accepted).toBe(true);

    // Invalid telemetry (out-of-bounds latitude) must be rejected and not overwrite fleet state
    const badTelem = await ingestor.ingest('nirai/v1/tn-chennai/drones/drone-sim-01/telemetry', {
      schema_version: '1.0',
      drone_id: 'drone-sim-01',
      jurisdiction: 'tn-chennai',
      timestamp: '2026-12-12T10:00:02Z',
      seq: 2,
      position: { lat: 999, lng: 80.275, source: 'sim' },
      height_agl_m: 40,
      heading_deg: 90,
      ground_speed_mps: 10,
      battery_pct: 90,
      gps_fix: '3d',
      gps_accuracy_m: 1.0,
      link_quality_pct: 99,
      flight_state: 'enroute'
    });
    expect(badTelem.accepted).toBe(false);

    const fleetRes = await request(app)
      .get('/v1/drones/fleet')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(fleetRes.status).toBe(200);
    expect(fleetRes.body.drones).toHaveLength(1);
    expect(fleetRes.body.drones[0].location).toEqual({ lat: 13.085, lng: 80.275 });
    expect(fleetRes.body.drones[0].positionSource).toBe('sim');
    expect(fleetRes.body.drones[0].batteryPct).toBe(91);
  });
});
