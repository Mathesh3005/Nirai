import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import WebSocket from 'ws';

process.env.NODE_ENV = 'test';
const { server } = await import('./server.js');
let baseUrl;

before(async () => {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

test('health endpoints remain public', async () => {
  for (const path of ['/', '/health']) {
    const response = await fetch(`${baseUrl}${path}`);
    assert.equal(response.status, 200, path);
  }
});

test('mock OTP endpoints fail closed and never issue a token', async () => {
  for (const path of ['/v1/auth/otp/request', '/v1/auth/otp/verify']) {
    const response = await fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ phone: '+919876543210', code: '666666', role: 'admin' })
    });
    assert.equal(response.status, 503, path);
    const body = await response.json();
    assert.equal(body.token, undefined);
  }
});

test('every operational REST route rejects requests without a verified token', async () => {
  const routes = [
    ['POST', '/v1/sos'],
    ['GET', '/v1/cases'],
    ['POST', '/v1/cases/case-101/verify'],
    ['GET', '/v1/officers/nearby'],
    ['POST', '/v1/cases/case-101/assign'],
    ['POST', '/v1/cases/case-101/dispatch-drone'],
    ['POST', '/v1/cases/case-101/cancel'],
    ['POST', '/v1/cases/case-101/resolve'],
    ['POST', '/v1/officers/location'],
    ['GET', '/v1/cases/case-101'],
    ['POST', '/v1/officers/usr-p1/duty'],
    ['GET', '/v1/drones/fleet'],
    ['POST', '/v1/drones/telemetry'],
    ['POST', '/v1/drones/stream-frame'],
    ['POST', '/v1/cases/case-101/stream-frame'],
    ['POST', '/v1/cases/case-101/stream-audio'],
    ['POST', '/v1/cases/clear-all'],
    ['POST', '/v1/drones/drone-m1/recall'],
    ['POST', '/v1/drones/ground-all'],
    ['GET', '/v1/geo/nearby']
  ];

  for (const [method, path] of routes) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: method === 'POST' ? '{}' : undefined
    });
    assert.equal(response.status, 401, `${method} ${path}`);
  }
});

test('invalid bearer token is rejected', async () => {
  const response = await fetch(`${baseUrl}/v1/cases`, {
    headers: { authorization: 'Bearer definitely-not-a-firebase-token' }
  });
  assert.equal(response.status, 401);
});

test('unauthenticated WebSocket clients are closed before receiving events', async () => {
  const wsUrl = baseUrl.replace(/^http/, 'ws');
  const client = new WebSocket(wsUrl);
  const code = await new Promise((resolve, reject) => {
    client.once('error', reject);
    client.once('open', () => client.send(JSON.stringify({ token: 'not-a-token' })));
    client.once('close', (closeCode) => resolve(closeCode));
  });
  assert.equal(code, 4403);
});
