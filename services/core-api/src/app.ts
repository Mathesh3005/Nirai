import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { AppConfig } from './config.js';
import type { DatabaseClient } from './db.js';
import { createAuthMiddleware } from './middleware/auth.js';
import { createAuthRouter } from './routes/auth.js';
import { createCasesRouter } from './routes/cases.js';
import { createOfficersRouter } from './routes/officers.js';
import { createAuditRouter } from './routes/audit.js';
import { createDronesRouter } from './routes/drones.js';
import { createMissionsRouter } from './routes/missions.js';
import { createIntegrationsRouter } from './routes/integrations.js';
import { createApprovalGate, type CommandPublisher } from './domain/approvalGate.js';
import { defaultWeatherProvider, type WeatherProvider } from './domain/preflight.js';
import { OutboxDispatcher, type WebhookPoster } from './integrations/outboxDispatcher.js';
import { loadOrGenerateApprovalKeyPair, type ApprovalKeyPair } from './security/approvalKeys.js';
import type { FirebasePhoneIdentity } from './security/firebaseIdToken.js';

export const CONTRACT_CHANNELS = [
  'capabilities',
  'telemetry',
  'events',
  'cmd',
  'ack',
  'video',
  'status'
] as const;

export function createApp(
  config: AppConfig,
  db: Pick<DatabaseClient, 'checkReady' | 'repo'>,
  broadcast: (type: string, payload: unknown) => void = () => {},
  approvalKeys: ApprovalKeyPair = loadOrGenerateApprovalKeyPair(process.env),
  publishCmd: CommandPublisher = () => {},
  weatherProvider: WeatherProvider = defaultWeatherProvider,
  webhookPoster?: WebhookPoster,
  verifyFirebasePhone?: (idToken: string, projectId: string) => Promise<FirebasePhoneIdentity>
) {
  const app = express();
  const outbox = new OutboxDispatcher(config.INTEGRATION_HMAC_SECRET, webhookPoster);
  const emitEvent = (type: string, payload: unknown) => {
    broadcast(type, payload);
    outbox.enqueue(type, payload);
  };
  const allowedOrigins = config.CORS_ORIGINS.split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || allowedOrigins.includes(origin)) {
          cb(null, true);
          return;
        }
        if (
          config.NODE_ENV !== 'production' &&
          /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/.test(
            origin
          )
        ) {
          cb(null, true);
          return;
        }
        cb(new Error('Origin not allowed by CORS'));
      },
      credentials: true
    })
  );
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      }
    })
  );

  const { authenticate, requireRole } = createAuthMiddleware(config.JWT_SECRET);

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'nirai-core-api',
      jurisdiction: config.JURISDICTION,
      timestamp: new Date().toISOString()
    });
  });

  app.get('/health/ready', async (_req, res) => {
    try {
      const readiness = await db.checkReady();
      if (!readiness.postgres || !readiness.postgis) {
        res.status(503).json({ status: 'not_ready', ...readiness });
        return;
      }
      res.json({ status: 'ready', ...readiness });
    } catch {
      res.status(503).json({ status: 'not_ready', postgres: false, postgis: false });
    }
  });

  app.get('/v1/meta/contract', (_req, res) => {
    res.json({
      schema_version: '1.0',
      jurisdiction: config.JURISDICTION,
      topic_prefix: `nirai/v1/${config.JURISDICTION}/drones/{drone_id}`,
      channels: CONTRACT_CHANNELS
    });
  });

  app.get('/v1/core/whoami', authenticate, (req, res) => {
    res.json({ user: req.user });
  });

  app.get('/v1/core/admin/ping', requireRole('admin', 'supervisor'), (req, res) => {
    res.json({ ok: true, actor: req.user?.sub, role: req.user?.role });
  });

  app.use(createAuthRouter(config, db.repo, requireRole, verifyFirebasePhone));
  app.use(createCasesRouter(config, db.repo, authenticate, requireRole, emitEvent));
  app.use(createOfficersRouter(config, db.repo, requireRole, emitEvent));
  const gate = createApprovalGate({
    repo: db.repo,
    approvalKeys,
    publishCmd,
    broadcast: emitEvent,
    weatherProvider
  });

  app.use(createAuditRouter(db.repo, requireRole));
  app.use(createDronesRouter(config, db.repo, approvalKeys, requireRole));
  app.use(createMissionsRouter(config, db.repo, gate, requireRole));
  app.use(createIntegrationsRouter(config, db.repo, outbox, requireRole, emitEvent));

  (app as express.Express & { outbox?: OutboxDispatcher }).outbox = outbox;
  return app;
}
