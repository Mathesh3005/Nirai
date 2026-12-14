import crypto from 'node:crypto';
import http from 'node:http';

const API_URL = process.env.NIRAI_API_URL || 'http://localhost:8080';
const HMAC_SECRET = process.env.INTEGRATION_HMAC_SECRET || 'dev-only-hmac-secret-change-me';
const SOURCE = process.env.PARTNER_SOURCE || 'mock-tn-safety';
const LISTEN_PORT = Number(process.env.MOCK_PARTNER_PORT || 4200);

function sign(ts, body) {
  const hex = crypto.createHmac('sha256', HMAC_SECRET).update(`${ts}.${body}`, 'utf8').digest('hex');
  return `sha256=${hex}`;
}

async function sendMockAlert() {
  const payload = JSON.stringify({
    alertId: `mock-${Date.now()}`,
    lat: 13.0827,
    lng: 80.2707,
    address: 'Mock Partner Distress Point, Chennai',
    reporterName: 'Synthetic Test User',
    severityScore: 5
  });
  const ts = Math.floor(Date.now() / 1000).toString();
  const res = await fetch(`${API_URL}/v1/integrations/${SOURCE}/alerts`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Nirai-Timestamp': ts,
      'X-Nirai-Signature': sign(ts, payload)
    },
    body: payload
  });
  console.log('[mock-partner] alert response:', res.status, await res.json());
}

if (process.argv.includes('--send')) {
  sendMockAlert().catch((err) => {
    console.error(err);
    process.exit(1);
  });
} else {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => (raw += chunk));
    req.on('end', () => {
      console.log('[mock-partner] received outbound webhook:', req.headers['x-nirai-signature'], raw);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ received: true }));
    });
  });
  server.listen(LISTEN_PORT, () => {
    console.log(`[mock-partner] webhook receiver listening on :${LISTEN_PORT}`);
  });
}
