import { describe, it, expect } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { InMemoryRepository } from '../src/repos/inMemoryRepo.js';

const TEST_SECRET = 'test-only-jwt-secret-minimum-32-characters-long';

function makeConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    PORT: '4100',
    DATABASE_URL: 'postgres://nirai:test@localhost:5432/nirai',
    JWT_SECRET: TEST_SECRET,
    JURISDICTION: 'tn-chennai'
  });
}

function makeMockDb(ready: boolean) {
  const repo = new InMemoryRepository();
  return {
    repo,
    async checkReady() {
      if (!ready) throw new Error('db unreachable');
      return { postgres: true, postgis: true };
    }
  };
}

describe('core-api config validation', () => {
  it('rejects missing DATABASE_URL and short JWT_SECRET', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'test', JWT_SECRET: 'short' } as NodeJS.ProcessEnv)
    ).toThrow(/Invalid configuration/);
  });

  it('rejects dev-only JWT_SECRET placeholder in production', () => {
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        DATABASE_URL: 'postgres://nirai:secret@db:5432/nirai',
        JWT_SECRET: 'dev-only-jwt-secret-change-in-production-32chars'
      } as NodeJS.ProcessEnv)
    ).toThrow(/Production JWT_SECRET/);
  });
});

describe('core-api endpoints and RBAC', () => {
  it('returns 200 on GET /health and /v1/meta/contract', async () => {
    const app = createApp(makeConfig(), makeMockDb(true));

    const health = await request(app).get('/health');
    expect(health.status).toBe(200);
    expect(health.body.status).toBe('ok');
    expect(health.body.jurisdiction).toBe('tn-chennai');

    const meta = await request(app).get('/v1/meta/contract');
    expect(meta.status).toBe(200);
    expect(meta.body.schema_version).toBe('1.0');
    expect(meta.body.channels).toContain('cmd');
  });

  it('returns 200 on /health/ready when Postgres+PostGIS is healthy and 503 when unreachable', async () => {
    const healthyApp = createApp(makeConfig(), makeMockDb(true));
    const ok = await request(healthyApp).get('/health/ready');
    expect(ok.status).toBe(200);
    expect(ok.body).toEqual({ status: 'ready', postgres: true, postgis: true });

    const degradedApp = createApp(makeConfig(), makeMockDb(false));
    const fail = await request(degradedApp).get('/health/ready');
    expect(fail.status).toBe(503);
    expect(fail.body.status).toBe('not_ready');
  });

  it('enforces 401 without token and 403 for insufficient role', async () => {
    const app = createApp(makeConfig(), makeMockDb(true));

    const unauthWhoami = await request(app).get('/v1/core/whoami');
    expect(unauthWhoami.status).toBe(401);

    const operatorToken = jwt.sign(
      { sub: 'usr-op1', role: 'operator', jurisdiction: 'tn-chennai' },
      TEST_SECRET,
      { expiresIn: '5m' }
    );

    const whoami = await request(app)
      .get('/v1/core/whoami')
      .set('Authorization', `Bearer ${operatorToken}`);
    expect(whoami.status).toBe(200);
    expect(whoami.body.user.role).toBe('operator');

    const forbidden = await request(app)
      .get('/v1/core/admin/ping')
      .set('Authorization', `Bearer ${operatorToken}`);
    expect(forbidden.status).toBe(403);

    const adminToken = jwt.sign(
      { sub: 'usr-adm1', role: 'admin', jurisdiction: 'tn-chennai' },
      TEST_SECRET,
      { expiresIn: '5m' }
    );
    const allowed = await request(app)
      .get('/v1/core/admin/ping')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(allowed.status).toBe(200);
    expect(allowed.body.ok).toBe(true);
  });

  it('creates a least-privilege Core API session from a verified Firebase phone identity', async () => {
    const repo = new InMemoryRepository();
    const app = createApp(
      makeConfig(),
      { ...makeMockDb(true), repo },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async (idToken, projectId) => {
        expect(idToken).toBe('verified-firebase-id-token');
        expect(projectId).toBe('siteon-47a8f');
        return { uid: 'firebase-user-1', phoneNumber: '+919876543210' };
      }
    );

    const denied = await request(app).post('/v1/auth/firebase/session');
    expect(denied.status).toBe(401);

    const session = await request(app)
      .post('/v1/auth/firebase/session')
      .set('Authorization', 'Bearer verified-firebase-id-token')
      .send({ displayName: 'Test User', role: 'admin' });
    expect(session.status).toBe(200);
    expect(session.body.user.role).toBe('civilian');
    expect(session.body.user.phone).toBe('+919876543210');

    const whoami = await request(app)
      .get('/v1/core/whoami')
      .set('Authorization', `Bearer ${session.body.token}`);
    expect(whoami.status).toBe(200);
    expect(whoami.body.user.role).toBe('civilian');
  });

  it('rejects invalid Firebase phone identities without creating a database user', async () => {
    const repo = new InMemoryRepository();
    const app = createApp(
      makeConfig(),
      { ...makeMockDb(true), repo },
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      async () => { throw new Error('invalid token'); }
    );
    const response = await request(app)
      .post('/v1/auth/firebase/session')
      .set('Authorization', 'Bearer invalid');
    expect(response.status).toBe(401);
    expect(response.body.error).toContain('Firebase phone verification failed');
  });
});
