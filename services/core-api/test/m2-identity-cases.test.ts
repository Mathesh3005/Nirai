import crypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { InMemoryRepository } from '../src/repos/inMemoryRepo.js';
import { generateTotpCode, hashPassword } from '../src/security/crypto.js';
import { assertValidCaseTransition, ForbiddenTransitionError } from '../src/domain/caseStateMachine.js';

const TEST_SECRET = 'test-only-jwt-secret-minimum-32-characters-long';
const OPERATOR_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
const ADMIN_TOTP_SECRET = 'NB2W45DFOIZA====';

describe('M2 Identity, Roles, Case State Machine & Audit Chain', () => {
  let repo: InMemoryRepository;
  let app: ReturnType<typeof createApp>;
  let broadcasts: Array<{ type: string; payload: unknown }>;
  const adminId = crypto.randomUUID();
  const operatorId = crypto.randomUUID();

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

    repo.seedUser({
      id: operatorId,
      jurisdiction: 'tn-chennai',
      phone: '+919000000002',
      email: 'operator@nirai.local',
      displayName: 'Control Operator',
      role: 'operator',
      badgeId: 'TNP-OP-1',
      policeIdVerified: true,
      passwordHash: hashPassword('StrongOpPass!2026'),
      totpSecret: OPERATOR_TOTP_SECRET
    });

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
      (type, payload) => broadcasts.push({ type, payload })
    );
  });

  async function loginOtp(phone: string, name: string, attemptedRole?: string) {
    const reqRes = await request(app).post('/v1/auth/otp/request').send({ phone, displayName: name });
    expect(reqRes.status).toBe(200);
    const verifyRes = await request(app).post('/v1/auth/otp/verify').send({
      phone,
      code: reqRes.body.devOtp,
      name,
      ...(attemptedRole ? { role: attemptedRole } : {})
    });
    return verifyRes;
  }

  async function loginOperator(email: string, password: string, totpSecret: string) {
    const res = await request(app).post('/v1/auth/operator/login').send({
      email,
      password,
      totpCode: generateTotpCode(totpSecret)
    });
    expect(res.status).toBe(200);
    return res.body.token as string;
  }

  it('rejects wrong OTP and ignores client-supplied role escalation', async () => {
    const reqRes = await request(app).post('/v1/auth/otp/request').send({ phone: '+919876543210' });
    expect(reqRes.status).toBe(200);

    const badVerify = await request(app).post('/v1/auth/otp/verify').send({
      phone: '+919876543210',
      code: '000000'
    });
    expect(badVerify.status).toBe(401);

    const verifyRes = await request(app).post('/v1/auth/otp/verify').send({
      phone: '+919876543210',
      code: reqRes.body.devOtp,
      name: 'Priya',
      role: 'admin'
    });
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.user.role).toBe('civilian');
    expect(verifyRes.body.token).toBeTruthy();
  });

  it('requires valid TOTP for operator login and admin RBAC for role grants', async () => {
    const badTotp = await request(app).post('/v1/auth/operator/login').send({
      email: 'operator@nirai.local',
      password: 'StrongOpPass!2026',
      totpCode: '000000'
    });
    expect(badTotp.status).toBe(401);

    const opToken = await loginOperator('operator@nirai.local', 'StrongOpPass!2026', OPERATOR_TOTP_SECRET);
    const adminToken = await loginOperator('admin@nirai.local', 'StrongAdminPass!2026', ADMIN_TOTP_SECRET);

    const officerLogin = await loginOtp('+919876543211', 'Insp. Arumugam');
    const officerId = officerLogin.body.user.id;

    // Non-admin cannot elevate roles
    const opGrant = await request(app)
      .post('/v1/admin/users/grant-role')
      .set('Authorization', `Bearer ${opToken}`)
      .send({ userId: officerId, role: 'police', badgeId: 'TNP-4029' });
    expect(opGrant.status).toBe(403);

    const adminGrant = await request(app)
      .post('/v1/admin/users/grant-role')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: officerId, role: 'police', badgeId: 'TNP-4029' });
    expect(adminGrant.status).toBe(200);
    expect(adminGrant.body.user.role).toBe('police');
    expect(adminGrant.body.user.policeIdVerified).toBe(true);
  });

  it('enforces SOS authentication, idempotency, and per-case civilian privacy', async () => {
    const unauth = await request(app).post('/v1/sos').send({ lat: 13.0827, lng: 80.2707 });
    expect(unauth.status).toBe(401);

    const civ1 = await loginOtp('+919876543210', 'Priya');
    const civ2 = await loginOtp('+919876543299', 'Other Citizen');
    const idemKey = crypto.randomUUID();

    const first = await request(app)
      .post('/v1/sos')
      .set('Authorization', `Bearer ${civ1.body.token}`)
      .send({ idempotencyKey: idemKey, lat: 13.085, lng: 80.275, address: 'Anna Flyover' });
    expect(first.status).toBe(201);
    expect(first.body.idempotentReplay).toBe(false);
    const createdEvent = broadcasts.find((event) => event.type === 'CASE_CREATED');
    expect(createdEvent).toBeDefined();
    expect(createdEvent?.payload).toMatchObject({
      id: first.body.caseId,
      location: { lat: 13.085, lng: 80.275 }
    });

    const replay = await request(app)
      .post('/v1/sos')
      .set('Authorization', `Bearer ${civ1.body.token}`)
      .send({ idempotencyKey: idemKey, lat: 13.085, lng: 80.275, address: 'Anna Flyover' });
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.caseId).toBe(first.body.caseId);

    // Civilians cannot list all cases or inspect another citizen's case
    const listCiv = await request(app)
      .get('/v1/cases')
      .set('Authorization', `Bearer ${civ1.body.token}`);
    expect(listCiv.status).toBe(403);

    const crossRead = await request(app)
      .get(`/v1/cases/${first.body.caseId}`)
      .set('Authorization', `Bearer ${civ2.body.token}`);
    expect(crossRead.status).toBe(403);

    const ownRead = await request(app)
      .get(`/v1/cases/${first.body.caseId}`)
      .set('Authorization', `Bearer ${civ1.body.token}`);
    expect(ownRead.status).toBe(200);
    expect(ownRead.body.case.status).toBe('raised');
  });

  it('enforces the case state machine, on-duty officer geo lookup, and tamper-evident audit chain', async () => {
    const adminToken = await loginOperator('admin@nirai.local', 'StrongAdminPass!2026', ADMIN_TOTP_SECRET);
    const opToken = await loginOperator('operator@nirai.local', 'StrongOpPass!2026', OPERATOR_TOTP_SECRET);
    const civ = await loginOtp('+919876543210', 'Priya');
    const offInitial = await loginOtp('+919876543211', 'Insp. Arumugam');
    const officerId = offInitial.body.user.id;

    await request(app)
      .post('/v1/admin/users/grant-role')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: officerId, role: 'police', badgeId: 'TNP-4029' });

    const offLogin = await loginOtp('+919876543211', 'Insp. Arumugam');
    const officerToken = offLogin.body.token as string;
    expect(offLogin.body.user.role).toBe('police');

    // Officer starts off-duty
    await request(app)
      .post(`/v1/officers/${officerId}/duty`)
      .set('Authorization', `Bearer ${officerToken}`)
      .send({ onDuty: false });

    const sos = await request(app)
      .post('/v1/sos')
      .set('Authorization', `Bearer ${civ.body.token}`)
      .send({ lat: 13.0875, lng: 80.279, address: 'Chennai Central' });
    const caseId = sos.body.caseId as string;

    // Cannot skip verifying -> unit_assigned
    const skipAssign = await request(app)
      .post(`/v1/cases/${caseId}/assign`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ officerUserId: officerId });
    expect(skipAssign.status).toBe(409);

    // Verify case
    const verify = await request(app)
      .post(`/v1/cases/${caseId}/verify`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ isFalseAlarm: false, notes: 'Confirmed on call-back' });
    expect(verify.status).toBe(200);
    expect(verify.body.case.status).toBe('verifying');

    // Cannot assign off-duty officer
    const assignOffDuty = await request(app)
      .post(`/v1/cases/${caseId}/assign`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ officerUserId: officerId });
    expect(assignOffDuty.status).toBe(409);

    // Officer goes on duty and reports location
    await request(app)
      .post('/v1/officers/location')
      .set('Authorization', `Bearer ${officerToken}`)
      .send({ lat: 13.085, lng: 80.274, onDuty: true });

    const nearby = await request(app)
      .get('/v1/geo/nearby?lat=13.0875&lng=80.279&radius=2000')
      .set('Authorization', `Bearer ${opToken}`);
    expect(nearby.status).toBe(200);
    expect(nearby.body.nearbyOfficers).toHaveLength(1);
    expect(nearby.body.nearbyOptedInUsersCount).toBe(0);

    // Assign on-duty officer
    const assign = await request(app)
      .post(`/v1/cases/${caseId}/assign`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ officerUserId: officerId });
    expect(assign.status).toBe(200);
    expect(assign.body.case.status).toBe('unit_assigned');

    // Direct user transition to airborne is forbidden (approval gate only)
    expect(() =>
      assertValidCaseTransition('drone_requested', 'airborne', {
        kind: 'user',
        userId: adminId,
        role: 'admin'
      })
    ).toThrow(ForbiddenTransitionError);

    // Resolve case
    const resolved = await request(app)
      .post(`/v1/cases/${caseId}/resolve`)
      .set('Authorization', `Bearer ${opToken}`)
      .send({ notes: 'Officer arrived and secured scene' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.case.status).toBe('resolved');

    // Cannot cancel a closed case
    const cancelClosed = await request(app)
      .post(`/v1/cases/${caseId}/cancel`)
      .set('Authorization', `Bearer ${civ.body.token}`)
      .send({ reason: 'mistake' });
    expect(cancelClosed.status).toBe(409);

    // Audit chain verifies cleanly
    const auditOk = await request(app)
      .get('/v1/audit/verify')
      .set('Authorization', `Bearer ${opToken}`);
    expect(auditOk.status).toBe(200);
    expect(auditOk.body.valid).toBe(true);
    expect(auditOk.body.checkedCount).toBe(4);

    // Tamper with row 2 and verify detector catches it
    repo.caseEvents[1].payload = { tampered: true };
    const auditTampered = await request(app)
      .get('/v1/audit/verify')
      .set('Authorization', `Bearer ${opToken}`);
    expect(auditTampered.status).toBe(200);
    expect(auditTampered.body.valid).toBe(false);
    expect(auditTampered.body.brokenAtSeq).toBe(2);
    expect(broadcasts.some((b) => b.type === 'CASE_CREATED')).toBe(true);
  });

  it('allows operator login without TOTP when TOTP_ENABLED is false', async () => {
    const devConfig = loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgres://localhost/test',
      JWT_SECRET: 'test-jwt-secret-must-be-at-least-32-chars'
    });
    expect(devConfig.TOTP_ENABLED).toBe(false);

    const noTotpApp = createApp(devConfig, {
      repo,
      async checkReady() {
        return { postgres: true, postgis: true };
      }
    });

    const okRes = await request(noTotpApp).post('/v1/auth/operator/login').send({
      email: 'operator@nirai.local',
      password: 'StrongOpPass!2026'
    });
    expect(okRes.status).toBe(200);
    expect(okRes.body.token).toBeTruthy();

    const badPassRes = await request(noTotpApp).post('/v1/auth/operator/login').send({
      email: 'operator@nirai.local',
      password: 'WrongPassword!'
    });
    expect(badPassRes.status).toBe(401);
  });

  it('delivers a development-only simulated drone update to the reporting app without changing real case status', async () => {
    const devConfig = loadConfig({
      NODE_ENV: 'development',
      DATABASE_URL: 'postgres://localhost/test',
      JWT_SECRET: TEST_SECRET
    });
    app = createApp(devConfig, {
      repo,
      async checkReady() {
        return { postgres: true, postgis: true };
      }
    }, (type, payload) => broadcasts.push({ type, payload }));

    const civilian = await loginOtp('+919876543210', 'Priya');
    const created = await request(app)
      .post('/v1/sos')
      .set('Authorization', `Bearer ${civilian.body.token}`)
      .send({ idempotencyKey: crypto.randomUUID(), lat: 13.0827, lng: 80.2707 });
    expect(created.status).toBe(201);

    const operatorToken = await loginOperator('operator@nirai.local', 'StrongOpPass!2026', OPERATOR_TOTP_SECRET);
    const simulated = await request(app)
      .post(`/v1/cases/${created.body.caseId}/simulate-drone-dispatch`)
      .set('Authorization', `Bearer ${operatorToken}`)
      .send({});
    expect(simulated.status).toBe(200);
    expect(simulated.body.simulation).toMatchObject({ state: 'drone_dispatched', simulated: true });

    const status = await request(app)
      .get(`/v1/cases/${created.body.caseId}`)
      .set('Authorization', `Bearer ${civilian.body.token}`);
    expect(status.status).toBe(200);
    expect(status.body.case.status).toBe('raised');
    expect(status.body.simulation.simulated).toBe(true);
    expect(broadcasts.some((event) => event.type === 'CASE_SIMULATION_UPDATED')).toBe(true);
  });
});
