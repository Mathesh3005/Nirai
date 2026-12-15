import http from 'node:http';
import jwt from 'jsonwebtoken';
import mqtt from 'mqtt';
import { WebSocket, WebSocketServer } from 'ws';
import { loadConfig } from './config.js';
import { createDatabase } from './db.js';
import { createApp } from './app.js';
import { createDroneIngestor } from './mqtt/droneIngestor.js';
import { loadOrGenerateApprovalKeyPair } from './security/approvalKeys.js';

async function main() {
  const config = loadConfig();
  const db = createDatabase(config.DATABASE_URL);
  const approvalKeys = loadOrGenerateApprovalKeyPair();

  if (config.AUTO_MIGRATE) {
    await db.migrate();
  }
  if (config.BOOTSTRAP_ADMIN_EMAIL && config.BOOTSTRAP_ADMIN_PASSWORD) {
    const created = await db.bootstrapAdmin({
      email: config.BOOTSTRAP_ADMIN_EMAIL,
      displayName: config.BOOTSTRAP_ADMIN_NAME,
      password: config.BOOTSTRAP_ADMIN_PASSWORD,
      jurisdiction: config.JURISDICTION
    });
    if (created) {
      console.log(`[core-api] created one-time bootstrap administrator ${config.BOOTSTRAP_ADMIN_EMAIL}`);
    } else {
      console.warn('[core-api] bootstrap admin was not created; an admin already exists or the email is already in use');
    }
  }

  let wss: WebSocketServer;
  const authorizedClients = new WeakSet<WebSocket>();
  const broadcast = (type: string, payload: unknown) => {
    if (!wss) return;
    const msg = JSON.stringify({ type, payload });
    for (const client of wss.clients) {
      if (authorizedClients.has(client) && client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  };

  const ingestor = createDroneIngestor(db.repo, broadcast);
  const mqttClient = config.MQTT_URL
    ? mqtt.connect(config.MQTT_URL, {
        clientId: `nirai-core-api-${process.pid}`,
        reconnectPeriod: 3000
      })
    : null;

  mqttClient?.on('connect', () => {
    mqttClient.subscribe(`nirai/v1/${config.JURISDICTION}/drones/+/+`, { qos: 1 });
  });

  mqttClient?.on('message', (topic, message) => {
    ingestor.ingest(topic, message).catch((err) => {
      console.error('[core-api] MQTT ingest error:', err);
    });
  });

  const publishCmd = (topic: string, payload: Record<string, unknown>) =>
    new Promise<void>((resolve, reject) => {
      if (!mqttClient?.connected) {
        reject(new Error('MQTT broker is not configured or unavailable'));
        return;
      }
      mqttClient.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

  const app = createApp(config, db, broadcast, approvalKeys, publishCmd);
  const server = http.createServer(app);
  wss = new WebSocketServer({ server, path: '/v1/core/ws' });

  wss.on('connection', (socket) => {
    const authTimeout = setTimeout(() => socket.close(4401, 'Authentication required'), 5000);
    socket.on('message', (raw) => {
      if (authorizedClients.has(socket)) return;
      try {
        const message = JSON.parse(raw.toString()) as { type?: string; token?: string };
        if (message.type !== 'AUTHENTICATE' || typeof message.token !== 'string') throw new Error('missing auth');
        const claims = jwt.verify(message.token, config.JWT_SECRET) as { role?: string; jurisdiction?: string };
        if (!['operator', 'supervisor', 'admin'].includes(claims.role || '') ||
            (claims.jurisdiction && claims.jurisdiction !== config.JURISDICTION)) throw new Error('not authorized');
        clearTimeout(authTimeout);
        authorizedClients.add(socket);
        socket.send(JSON.stringify({
          type: 'CORE_CONNECTED',
          jurisdiction: config.JURISDICTION,
          timestamp: new Date().toISOString()
        }));
      } catch {
        clearTimeout(authTimeout);
        socket.close(4403, 'Invalid dashboard session');
      }
    });
    socket.on('close', () => clearTimeout(authTimeout));
  });

  server.listen(config.PORT, () => {
    console.log(`[core-api] listening on :${config.PORT} (jurisdiction=${config.JURISDICTION})`);
  });

  const shutdown = async () => {
    mqttClient?.end(true);
    wss.close();
    server.close();
    await db.close();
    process.exit(0);
  };

  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

main().catch((err) => {
  console.error('[core-api] fatal startup error:', err);
  process.exit(1);
});
