import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { UserRole } from '../middleware/auth.js';
import type { CoreRepository } from '../repos/types.js';
import { verifyWebhookSignature } from '../integrations/hmac.js';
import type { OutboxDispatcher } from '../integrations/outboxDispatcher.js';

const inboundAlertSchema = z.object({
  alertId: z.string().trim().min(2).max(100),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().trim().max(300).optional(),
  reporterName: z.string().trim().max(120).optional(),
  reporterPhone: z.string().trim().max(20).optional(),
  severityScore: z.number().int().min(1).max(5).default(5)
});

const webhookSubSchema = z.object({
  source: z.string().trim().min(2).max(64),
  targetUrl: z.string().url()
});

export function createIntegrationsRouter(
  config: AppConfig,
  repo: CoreRepository,
  outbox: OutboxDispatcher,
  requireRole: (...roles: UserRole[]) => any,
  broadcast: (type: string, payload: unknown) => void
) {
  const router = Router();

  router.post('/v1/integrations/:source/alerts', async (req, res) => {
    const source = req.params.source;
    if (!/^[a-z0-9_-]+$/i.test(source)) {
      res.status(400).json({ error: 'Invalid integration source identifier' });
      return;
    }

    const rawBody =
      typeof (req as any).rawBody === 'string' ? (req as any).rawBody : JSON.stringify(req.body ?? {});

    const sigCheck = verifyWebhookSignature({
      secret: config.INTEGRATION_HMAC_SECRET,
      timestampHeader: req.header('x-nirai-timestamp'),
      signatureHeader: req.header('x-nirai-signature'),
      rawBody
    });

    if (!sigCheck.ok) {
      res.status(401).json({ error: sigCheck.reason });
      return;
    }

    const parsed = inboundAlertSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid alert payload', details: parsed.error.flatten() });
      return;
    }

    const idempotencyKey = `ext:${source}:${parsed.data.alertId}`;
    const partnerPhone = `+00-${source}`.slice(0, 20);
    let partnerUser = await repo.findUserByPhone(partnerPhone);
    if (!partnerUser) {
      partnerUser = await repo.createCivilianUser({
        phone: partnerPhone,
        displayName: `Partner (${source})`,
        jurisdiction: config.JURISDICTION
      });
    }

    const { caseRecord, created } = await repo.createOrGetSosCase({
      jurisdiction: config.JURISDICTION,
      idempotencyKey,
      reporterUserId: partnerUser.id,
      reporterName: parsed.data.reporterName || `Partner Alert (${source})`,
      reporterPhone: parsed.data.reporterPhone || partnerPhone,
      lat: parsed.data.lat,
      lng: parsed.data.lng,
      address: parsed.data.address || `External alert from ${source}`,
      severityScore: parsed.data.severityScore
    });

    if (created) {
      broadcast('CASE_CREATED', caseRecord);
    }

    res.status(created ? 201 : 200).json({
      success: true,
      source,
      idempotentReplay: !created,
      caseId: caseRecord.id,
      status: caseRecord.status
    });
  });

  router.post('/v1/integrations/webhooks', requireRole('admin'), (req, res) => {
    const parsed = webhookSubSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid webhook subscription' });
      return;
    }
    const sub = {
      id: crypto.randomUUID(),
      source: parsed.data.source,
      targetUrl: parsed.data.targetUrl
    };
    outbox.addSubscription(sub);
    res.status(201).json({ success: true, subscription: sub });
  });

  router.get(
    '/v1/integrations/events/stream',
    requireRole('operator', 'supervisor', 'admin'),
    (req, res) => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      res.write(`event: connected\ndata: ${JSON.stringify({ jurisdiction: config.JURISDICTION })}\n\n`);
      outbox.addSseClient(res);
      req.on('close', () => res.end());
    }
  );

  return router;
}
