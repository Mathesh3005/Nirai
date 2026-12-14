import crypto from 'node:crypto';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { loadConfig } from '../src/config.js';
import { createApp } from '../src/app.js';
import { InMemoryRepository } from '../src/repos/inMemoryRepo.js';
import { signWebhookPayload } from '../src/integrations/hmac.js';
import type { OutboxDispatcher } from '../src/integrations/outboxDispatcher.js';

const TEST_SECRET = 'test-only-jwt-secret-minimum-32-characters-long';
const HMAC_SECRET = 'test-hmac-secret-minimum-16-chars';

describe('M6 Integration Gateway (HMAC Alerts, Idempotency & Outbox)', () => {
  let repo: InMemoryRepository;
  let app: ReturnType<typeof createApp> & { outbox?: OutboxDispatcher };
  let deliveredWebhooks: Array<{ url: string; body: string; headers: Record<string, string> }>;

  beforeEach(() => {
    repo = new InMemoryRepository();
    deliveredWebhooks = [];

    const config = loadConfig({
      NODE_ENV: 'test',
      PORT: '4100',
      DATABASE_URL: 'postgres://nirai:test@localhost:5432/nirai',
      JWT_SECRET: TEST_SECRET,
      INTEGRATION_HMAC_SECRET: HMAC_SECRET,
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
      () => {},
      undefined,
      () => {},
      undefined,
      async (url, body, headers) => {
        deliveredWebhooks.push({ url, body, headers });
        return true;
      }
    );
  });

  it('rejects missing, tampered, or >5-minute-old HMAC alert webhooks with 401', async () => {
    const body = JSON.stringify({ alertId: 'ext-100', lat: 13.0827, lng: 80.2707 });
    const nowSec = Math.floor(Date.now() / 1000).toString();

    const noSig = await request(app)
      .post('/v1/integrations/kaaval-uthavi/alerts')
      .set('Content-Type', 'application/json')
      .send(body);
    expect(noSig.status).toBe(401);

    const badSig = await request(app)
      .post('/v1/integrations/kaaval-uthavi/alerts')
      .set('Content-Type', 'application/json')
      .set('X-Nirai-Timestamp', nowSec)
      .set('X-Nirai-Signature', 'sha256=' + '0'.repeat(64))
      .send(body);
    expect(badSig.status).toBe(401);

    const staleTs = (Math.floor(Date.now() / 1000) - 600).toString();
    const staleSig = signWebhookPayload(HMAC_SECRET, staleTs, body);
    const staleRes = await request(app)
      .post('/v1/integrations/kaaval-uthavi/alerts')
      .set('Content-Type', 'application/json')
      .set('X-Nirai-Timestamp', staleTs)
      .set('X-Nirai-Signature', staleSig)
      .send(body);
    expect(staleRes.status).toBe(401);
  });

  it('ingests signed partner alert idempotently and delivers signed outbound outbox webhooks', async () => {
    const adminToken = jwt.sign(
      { sub: crypto.randomUUID(), role: 'admin', jurisdiction: 'tn-chennai' },
      TEST_SECRET,
      { expiresIn: '5m' }
    );

    const subRes = await request(app)
      .post('/v1/integrations/webhooks')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ source: 'kaaval-uthavi', targetUrl: 'https://partner.example.local/webhook' });
    expect(subRes.status).toBe(201);

    const body = JSON.stringify({
      alertId: 'ku-alert-777',
      lat: 13.085,
      lng: 80.275,
      address: 'Egmore Station',
      reporterName: 'Synthetic Partner Alert'
    });
    const ts = Math.floor(Date.now() / 1000).toString();
    const sig = signWebhookPayload(HMAC_SECRET, ts, body);

    const first = await request(app)
      .post('/v1/integrations/kaaval-uthavi/alerts')
      .set('Content-Type', 'application/json')
      .set('X-Nirai-Timestamp', ts)
      .set('X-Nirai-Signature', sig)
      .send(body);
    expect(first.status).toBe(201);
    expect(first.body.idempotentReplay).toBe(false);

    const replay = await request(app)
      .post('/v1/integrations/kaaval-uthavi/alerts')
      .set('Content-Type', 'application/json')
      .set('X-Nirai-Timestamp', ts)
      .set('X-Nirai-Signature', sig)
      .send(body);
    expect(replay.status).toBe(200);
    expect(replay.body.idempotentReplay).toBe(true);
    expect(replay.body.caseId).toBe(first.body.caseId);

    const flushed = await app.outbox!.flushPending();
    expect(flushed.delivered).toBe(1);
    expect(deliveredWebhooks).toHaveLength(1);
    expect(deliveredWebhooks[0].headers['x-nirai-signature'] ?? deliveredWebhooks[0].headers['X-Nirai-Signature']).toMatch(/^sha256=/);
  });
});
