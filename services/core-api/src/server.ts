import http from 'node:http';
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

  let wss: WebSocketServer;
  const broadcast = (type: string, payload: unknown) => {
    if (!wss) return;
    const msg = JSON.stringify({ type, payload });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(msg);
      }
    }
  };

  const ingestor = createDroneIngestor(db.repo, broadcast);
  const mqttClient = mqtt.connect(config.MQTT_URL, {
    clientId: `nirai-core-api-${process.pid}`,
    reconnectPeriod: 3000
  });

  mqttClient.on('connect', () => {
    mqttClient.subscribe(`nirai/v1/${config.JURISDICTION}/drones/+/+`, { qos: 1 });
  });

  mqttClient.on('message', (topic, message) => {
    ingestor.ingest(topic, message).catch((err) => {
      console.error('[core-api] MQTT ingest error:', err);
    });
  });

  const publishCmd = (topic: string, payload: Record<string, unknown>) =>
    new Promise<void>((resolve, reject) => {
      mqttClient.publish(topic, JSON.stringify(payload), { qos: 1 }, (err) => {
        if (err) reject(err);
        else resolve();
      });
    });

  const app = createApp(config, db, broadcast, approvalKeys, publishCmd);
  const server = http.createServer(app);
  wss = new WebSocketServer({ server, path: '/v1/core/ws' });

  wss.on('connection', (socket) => {
    socket.send(
      JSON.stringify({
        type: 'CORE_CONNECTED',
        jurisdiction: config.JURISDICTION,
        timestamp: new Date().toISOString()
      })
    );
  });

  server.listen(config.PORT, () => {
    console.log(`[core-api] listening on :${config.PORT} (jurisdiction=${config.JURISDICTION})`);
  });

  const shutdown = async () => {
    mqttClient.end(true);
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
