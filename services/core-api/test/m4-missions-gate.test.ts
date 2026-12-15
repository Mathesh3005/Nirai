import crypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { InMemoryRepository } from '../src/repos/inMemoryRepo.js';
import { createDroneIngestor } from '../src/mqtt/droneIngestor.js';
import {
  loadOrGenerateApprovalKeyPair,
  verifyApprovalSignature,
  type ApprovalKeyPair
} from '../src/security/approvalKeys.js';
import { generateTotpCode, hashPassword } from '../src/security/crypto.js';
import type { WeatherProvider } from '../src/domain/preflight.js';

const TEST_SECRET = 'test-only-jwt-secret-minimum-32-characters-long';
const OP1_TOTP = 'JBSWY3DPEHPK3PXP';
const OP2_TOTP = 'KRSXG5CTMVRXEZLU';

describe('M4 Missions, Signed Approval Gate, Failsafes & 1000-Cmd Fuzz', () => {
  let repo: InMemoryRepository;
  let app: ReturnType<typeof createApp>;
  let keys: ApprovalKeyPair;
  let publishedCmds: Array<{ topic: string; payload: Record<string, any> }>;
  let broadcasts: Array<{ type: string; payload: unknown }>;
  let weatherState: { windMps: number; rainMmHr: number };

  const op1Id = crypto.randomUUID();
  const op2Id = crypto.randomUUID();
  const officerId = crypto.randomUUID();
  const civId = crypto.randomUUID();

  beforeEach(() => {
    repo = new InMemoryRepository();
    publishedCmds = [];
    broadcasts = [];
    weatherState = { windMps: 4.0, rainMmHr: 0.0 };
    keys = loadOrGenerateApprovalKeyPair({ NODE_ENV: 'test' });

    repo.seedUser({
      id: op1Id,
      jurisdiction: 'tn-chennai',
      phone: '+919000000011',
      email: 'op1@nirai.local',
      displayName: 'Operator One',
      role: 'operator',
      badgeId: 'TNP-OP-1',
      policeIdVerified: true,
      passwordHash: hashPassword('OpPass1!2026'),
      totpSecret: OP1_TOTP
    });

    repo.seedUser({
      id: op2Id,
      jurisdiction: 'tn-chennai',
      phone: '+919000000012',
      email: 'op2@nirai.local',
      displayName: 'Supervisor Two',
      role: 'supervisor',
      badgeId: 'TNP-SUP-2',
      policeIdVerified: true,
      passwordHash: hashPassword('SupPass2!2026'),
      totpSecret: OP2_TOTP
    });

    repo.seedUser({
      id: officerId,
      jurisdiction: 'tn-chennai',
      phone: '+919000000013',
      email: null,
      displayName: 'Insp. Arumugam',
      role: 'police',
      badgeId: 'TNP-4029',
      policeIdVerified: true,
      passwordHash: null,
      totpSecret: null
    });

    repo.seedOfficer({
      userId: officerId,
      name: 'Insp. Arumugam',
      badgeId: 'TNP-4029',
      onDuty: true,
      vehicle: 'Patrol #04',
      location: { lat: 13.085, lng: 80.274 },
      lastHeartbeat: new Date().toISOString()
    });

    repo.seedUser({
      id: civId,
      jurisdiction: 'tn-chennai',
      phone: '+919876543210',
      email: null,
      displayName: 'Priya',
      role: 'civilian',
      badgeId: null,
      policeIdVerified: false,
      passwordHash: null,
      totpSecret: null
    });

    repo.drones.set('drone-sim-01', {
      id: 'drone-sim-01',
      jurisdiction: 'tn-chennai',
      vehicleType: 'sim',
      adapterName: 'nirai-sim-python',
      adapterVersion: '1.0.0',
      publicKeyPem: 'dummy-drone-pub',
      online: true,
      location: { lat: 13.0827, lng: 80.2707 },
      positionSource: 'sim',
      batteryPct: 92,
      altitudeM: 0,
      headingDeg: 0,
      speedMps: 0,
      flightState: 'idle',
      capabilities: {
        limits: { max_speed_mps: 20, max_altitude_m: 120 }
      },
      lastEvent: null,
      videoStream: null,
      lastTelemetryAt: new Date().toISOString()
    });

    const weatherProvider: WeatherProvider = {
      async getWeather() {
        return { ...weatherState, source: 'test-weather' };
      }
    };

    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4100',
      DATABASE_URL: 'postgres://nirai:test@localhost:5432/nirai',
      JWT_SECRET: TEST_SECRET,
      JURISDICTION: 'tn-chennai'
    });

    app = createApp(
      config,
      {
        repo,
        async checkReady() {
          return { postgres: true, postgis: true };
        }
      },
      (type, payload) => broadcasts.push({ type, payload }),
      keys,
      (topic, payload) => {
        publishedCmds.push({ topic, payload });
      },
      weatherProvider
    );
  });

  function signJwt(sub: string, role: 'civilian' | 'police' | 'operator' | 'supervisor' | 'admin') {
    return jwt.sign({ sub, role, jurisdiction: 'tn-chennai' }, TEST_SECRET, { expiresIn: '10m' });
  }

  async function loginOp(email: string, password: string, secret: string) {
    const res = await request(app).post('/v1/auth/operator/login').send({
      email,
      password,
      totpCode: generateTotpCode(secret)
    });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it('launches green-zone mission with Ed25519 signature and processes arrived/ack feedback', async () => {
    const op1Token = await loginOp('op1@nirai.local', 'OpPass1!2026', OP1_TOTP);
    const civToken = signJwt(civId, 'civilian');

    // Green zone point in T. Nagar, Chennai
    const sos = await request(app)
      .post('/v1/sos')
      .set('Authorization', `Bearer ${civToken}`)
      .send({ lat: 13.0418, lng: 80.2341, address: 'T. Nagar' });
    const caseId = sos.body.caseId as string;

    // Cannot launch before case is verified & assigned
    const premature = await request(app)
      .post(`/v1/cases/${caseId}/dispatch-drone`)
      .set('Authorization', `Bearer ${op1Token}`)
      .send({ droneId: 'drone-sim-01', pilotInCommand: 'Pilot Alpha' });
    expect(premature.status).toBe(409);
    expect(publishedCmds).toHaveLength(0);

    await request(app)
      .post(`/v1/cases/${caseId}/verify`)
      .set('Authorization', `Bearer ${op1Token}`)
      .send({ isFalseAlarm: false });

    await request(app)
      .post(`/v1/cases/${caseId}/assign`)
      .set('Authorization', `Bearer ${op1Token}`)
      .send({ officerUserId: officerId });

    const dispatch = await request(app)
      .post(`/v1/cases/${caseId}/dispatch-drone`)
      .set('Authorization', `Bearer ${op1Token}`)
      .send({ droneId: 'drone-sim-01', pilotInCommand: 'Pilot Alpha' });

    expect(dispatch.status).toBe(200);
    expect(dispatch.body.approvedNow).toBe(true);
    expect(dispatch.body.mission.status).toBe('active');
    expect(publishedCmds).toHaveLength(1);

    const cmd = publishedCmds[0].payload;
    expect(
      verifyApprovalSignature(
        {
          approvalId: cmd.approval.approval_id,
          missionId: cmd.mission_id,
          droneId: cmd.drone_id,
          commandId: cmd.command_id,
          commandType: cmd.command_type,
          operatorId: cmd.approval.operator_id,
          issuedAt: cmd.approval.issued_at,
          expiresAt: cmd.approval.expires_at,
          airspaceWeatherHash: cmd.approval.airspace_weather_hash
        },
        cmd.approval.signature,
        keys.publicKeyPem
      )
    ).toBe(true);

    // Drone emits arrived + ack completed
    const ingestor = createDroneIngestor(repo, (t, p) => broadcasts.push({ type: t, payload: p }));
    await ingestor.ingest('nirai/v1/tn-chennai/drones/drone-sim-01/events', {
      schema_version: '1.0',
      event_id: crypto.randomUUID(),
      drone_id: 'drone-sim-01',
      jurisdiction: 'tn-chennai',
      timestamp: new Date().toISOString(),
      event_type: 'arrived',
      severity: 'info',
      mission_id: cmd.mission_id
    });

    const caseAfterArrive = await request(app)
      .get(`/v1/cases/${caseId}`)
      .set('Authorization', `Bearer ${op1Token}`);
    expect(caseAfterArrive.body.case.status).toBe('on_scene');

    await ingestor.ingest('nirai/v1/tn-chennai/drones/drone-sim-01/ack', {
      schema_version: '1.0',
      command_id: cmd.command_id,
      mission_id: cmd.mission_id,
      drone_id: 'drone-sim-01',
      jurisdiction: 'tn-chennai',
      timestamp: new Date().toISOString(),
      status: 'completed'
    });

    const missionAfterAck = await request(app)
      .get(`/v1/missions/${cmd.mission_id}`)
      .set('Authorization', `Bearer ${op1Token}`);
    expect(missionAfterAck.body.mission.status).toBe('completed');
  });

  it('blocks RED airspace, enforces dual distinct operators on YELLOW, and enforces battery/weather gates', async () => {
    const op1Token = await loginOp('op1@nirai.local', 'OpPass1!2026', OP1_TOTP);
    const op2Token = await loginOp('op2@nirai.local', 'SupPass2!2026', OP2_TOTP);

    // Red zone: Chennai Airport VOMM-RED-01
    const redMission = await request(app)
      .post('/v1/missions')
      .set('Authorization', `Bearer ${op1Token}`)
      .send({
        droneId: 'drone-sim-01',
        lat: 13.0,
        lng: 80.17,
        pilotInCommand: 'Pilot Alpha'
      });
    const redApprove = await request(app)
      .post(`/v1/missions/${redMission.body.mission.id}/approve`)
      .set('Authorization', `Bearer ${op1Token}`);
    expect(redApprove.status).toBe(403);
    expect(publishedCmds).toHaveLength(0);

    // Yellow zone: Secretariat TN-YELLOW-SECRETARIAT
    const yellowMission = await request(app)
      .post('/v1/missions')
      .set('Authorization', `Bearer ${op1Token}`)
      .send({
        droneId: 'drone-sim-01',
        lat: 13.08,
        lng: 80.285,
        pilotInCommand: 'Pilot Alpha'
      });
    const yellowId = yellowMission.body.mission.id as string;

    const firstApproval = await request(app)
      .post(`/v1/missions/${yellowId}/approve`)
      .set('Authorization', `Bearer ${op1Token}`);
    expect(firstApproval.status).toBe(200);
    expect(firstApproval.body.approvedNow).toBe(false);
    expect(publishedCmds).toHaveLength(0);

    // Same operator cannot supply second approval
    const sameOpSecond = await request(app)
      .post(`/v1/missions/${yellowId}/approve`)
      .set('Authorization', `Bearer ${op1Token}`);
    expect(sameOpSecond.status).toBe(409);
    expect(publishedCmds).toHaveLength(0);

    // Second distinct operator completes approval
    const secondApproval = await request(app)
      .post(`/v1/missions/${yellowId}/approve`)
      .set('Authorization', `Bearer ${op2Token}`);
    expect(secondApproval.status).toBe(200);
    expect(secondApproval.body.approvedNow).toBe(true);
    expect(publishedCmds).toHaveLength(1);

    // Recall / abort sends signed return command
    const recallRes = await request(app)
      .post('/v1/drones/drone-sim-01/recall')
      .set('Authorization', `Bearer ${op2Token}`)
      .send({ reason: 'Weather deterioration' });
    expect(recallRes.status).toBe(200);
    expect(publishedCmds).toHaveLength(2);
    expect(publishedCmds[1].payload.command_type).toBe('return');

    // Low battery blocks launch
    const lowBatMission = await request(app)
      .post('/v1/missions')
      .set('Authorization', `Bearer ${op1Token}`)
      .send({ droneId: 'drone-sim-01', lat: 13.0418, lng: 80.2341, pilotInCommand: 'Pilot Alpha' });
    repo.drones.get('drone-sim-01')!.batteryPct = 15;
    const lowBatApprove = await request(app)
      .post(`/v1/missions/${lowBatMission.body.mission.id}/approve`)
      .set('Authorization', `Bearer ${op1Token}`);
    expect(lowBatApprove.status).toBe(409);

    // Bad weather blocks launch even if battery recovers
    repo.drones.get('drone-sim-01')!.batteryPct = 95;
    weatherState.windMps = 18;
    const badWeatherApprove = await request(app)
      .post(`/v1/missions/${lowBatMission.body.mission.id}/approve`)
      .set('Authorization', `Bearer ${op1Token}`);
    expect(badWeatherApprove.status).toBe(409);
    expect(publishedCmds).toHaveLength(2);
  });

  it('requires persistent mission keys in production unless explicitly using temporary ephemeral keys', () => {
    expect(() => loadOrGenerateApprovalKeyPair({ NODE_ENV: 'production' })).toThrow(/required in production/);
    const temporary = loadOrGenerateApprovalKeyPair({
      NODE_ENV: 'production',
      ALLOW_EPHEMERAL_APPROVAL_KEYS: 'true'
    });
    expect(temporary.publicKeyId).toContain('ephemeral');
    expect(temporary.publicKeyPem).toContain('BEGIN PUBLIC KEY');
    expect(temporary.privateKeyPem).toContain('BEGIN PRIVATE KEY');
  });

  it('Gate Fuzz Test: 1,000 malformed or unauthorized launch commands produce 0 launches', async () => {
    const op1Token = await loginOp('op1@nirai.local', 'OpPass1!2026', OP1_TOTP);
    const civToken = signJwt(civId, 'civilian');
    const policeToken = signJwt(officerId, 'police');

    // Draft mission in a RED zone and an unverified case
    const redDraft = await request(app)
      .post('/v1/missions')
      .set('Authorization', `Bearer ${op1Token}`)
      .send({ droneId: 'drone-sim-01', lat: 13.0, lng: 80.17, pilotInCommand: 'Pilot Alpha' });
    const redMissionId = redDraft.body.mission.id as string;

    const unverifiedSos = await request(app)
      .post('/v1/sos')
      .set('Authorization', `Bearer ${civToken}`)
      .send({ lat: 13.0418, lng: 80.2341 });
    const unverifiedCaseId = unverifiedSos.body.caseId as string;

    for (let i = 0; i < 1000; i++) {
      const mode = i % 6;
      if (mode === 0) {
        // Unauthenticated dispatch with forged airspaceConfirmed flag
        const res = await request(app)
          .post(`/v1/cases/${unverifiedCaseId}/dispatch-drone`)
          .send({ droneId: 'drone-sim-01', airspaceConfirmed: true, pilotInCommand: 'Fake' });
        expect(res.status).toBe(401);
      } else if (mode === 1) {
        // Forged JWT signature
        const res = await request(app)
          .post(`/v1/missions/${redMissionId}/approve`)
          .set('Authorization', `Bearer forged.jwt.token.${i}`);
        expect(res.status).toBe(401);
      } else if (mode === 2) {
        // Civilian or police trying to approve launch
        const tok = i % 2 === 0 ? civToken : policeToken;
        const res = await request(app)
          .post(`/v1/missions/${redMissionId}/approve`)
          .set('Authorization', `Bearer ${tok}`);
        expect(res.status).toBe(403);
      } else if (mode === 3) {
        // Operator attempting to launch into RED zone
        const res = await request(app)
          .post(`/v1/missions/${redMissionId}/approve`)
          .set('Authorization', `Bearer ${op1Token}`);
        expect(res.status).toBe(403);
      } else if (mode === 4) {
        // Operator attempting to launch on unverified case
        const res = await request(app)
          .post(`/v1/cases/${unverifiedCaseId}/dispatch-drone`)
          .set('Authorization', `Bearer ${op1Token}`)
          .send({ droneId: 'drone-sim-01', pilotInCommand: 'Pilot Alpha' });
        expect(res.status).toBe(409);
      } else {
        // Malformed dispatch payloads / unknown mission IDs
        const res = await request(app)
          .post(`/v1/missions/${crypto.randomUUID()}/approve`)
          .set('Authorization', `Bearer ${op1Token}`)
          .send({ garbage: i });
        expect(res.status).toBe(404);
      }
    }

    expect(publishedCmds).toHaveLength(0);
  }, 30_000);
});
