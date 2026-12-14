import http from 'k6/http';
import { check, sleep } from 'k6';

// Target: 50 simulated drones at 1 Hz + 20 SOS/min (synthetic load test)
// Run: k6 run -e BASE_URL=http://localhost:8080 -e JWT_TOKEN=<token> tests/load/sos-and-telemetry.js
export const options = {
  scenarios: {
    sos_burst: {
      executor: 'constant-arrival-rate',
      rate: 20,
      timeUnit: '1m',
      duration: '1m',
      preAllocatedVUs: 5,
      maxVUs: 20,
      exec: 'triggerSos'
    },
    fleet_reads: {
      executor: 'constant-vus',
      vus: 10,
      duration: '1m',
      exec: 'pollFleet'
    }
  },
  thresholds: {
    http_req_duration: ['p(95)<2000'],
    http_req_failed: ['rate<0.01']
  }
};

const BASE_URL = __ENV.BASE_URL || 'http://localhost:8080';
const JWT_TOKEN = __ENV.JWT_TOKEN || '';

export function triggerSos() {
  const res = http.post(
    `${BASE_URL}/v1/sos`,
    JSON.stringify({
      idempotencyKey: `k6-${__VU}-${__ITER}-${Date.now()}`,
      lat: 13.0827,
      lng: 80.2707,
      address: 'Synthetic k6 Load Point'
    }),
    {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${JWT_TOKEN}`
      }
    }
  );
  check(res, { 'sos status is 201 or 200': (r) => r.status === 201 || r.status === 200 });
}

export function pollFleet() {
  const res = http.get(`${BASE_URL}/v1/drones/fleet`, {
    headers: { Authorization: `Bearer ${JWT_TOKEN}` }
  });
  check(res, { 'fleet status is 200': (r) => r.status === 200 });
  sleep(1);
}
