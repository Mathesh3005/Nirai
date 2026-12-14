import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { UserRole } from '../middleware/auth.js';
import type { CoreRepository } from '../repos/types.js';
import type { ApprovalKeyPair } from '../security/approvalKeys.js';
import { sha256Hex } from '../security/crypto.js';

const enrollRequestSchema = z.object({
  droneId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9_-]+$/, 'Invalid droneId'),
  vehicleType: z.enum(['multirotor', 'vtol', 'phone_carried', 'sim']).default('sim')
});

const enrollCompleteSchema = z.object({
  enrollmentToken: z.string().min(16),
  dronePublicKeyPem: z.string().min(32),
  adapterName: z.string().trim().min(1).max(64).default('unknown'),
  adapterVersion: z.string().trim().min(1).max(32).default('1.0.0')
});

export function createDronesRouter(
  config: AppConfig,
  repo: CoreRepository,
  approvalKeys: ApprovalKeyPair,
  requireRole: (...roles: UserRole[]) => any
) {
  const router = Router();

  router.post(
    '/v1/drones/enroll',
    requireRole('admin', 'supervisor'),
    async (req, res) => {
      const parsed = enrollRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid enrollment payload', details: parsed.error.flatten() });
        return;
      }

      const rawToken = crypto.randomBytes(24).toString('hex');
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
      const jurisdiction = req.user!.jurisdiction || config.JURISDICTION;

      const enrollment = await repo.createDroneEnrollment({
        droneId: parsed.data.droneId,
        jurisdiction,
        vehicleType: parsed.data.vehicleType,
        tokenHash: sha256Hex(rawToken),
        createdBy: req.user!.sub,
        expiresAt
      });

      res.status(201).json({
        success: true,
        enrollmentId: enrollment.id,
        droneId: enrollment.droneId,
        jurisdiction: enrollment.jurisdiction,
        enrollmentToken: rawToken,
        expiresAt: enrollment.expiresAt.toISOString(),
        qrPayload: JSON.stringify({
          droneId: enrollment.droneId,
          jurisdiction: enrollment.jurisdiction,
          enrollmentToken: rawToken,
          mqttUrl: config.MQTT_URL
        })
      });
    }
  );

  router.post('/v1/drones/enroll/complete', async (req, res) => {
    const parsed = enrollCompleteSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid enrollment completion payload' });
      return;
    }

    const tokenHash = sha256Hex(parsed.data.enrollmentToken);
    const drone = await repo.completeDroneEnrollment({
      tokenHash,
      dronePublicKeyPem: parsed.data.dronePublicKeyPem,
      adapterName: parsed.data.adapterName,
      adapterVersion: parsed.data.adapterVersion
    });

    if (!drone) {
      res.status(401).json({ error: 'Invalid, expired, or already used enrollment token' });
      return;
    }

    res.json({
      success: true,
      droneId: drone.id,
      jurisdiction: drone.jurisdiction,
      topicPrefix: `nirai/v1/${drone.jurisdiction}/drones/${drone.id}`,
      mqttUrl: config.MQTT_URL,
      corePublicKeyId: approvalKeys.publicKeyId,
      corePublicKeyPem: approvalKeys.publicKeyPem
    });
  });

  router.get(
    '/v1/drones/fleet',
    requireRole('police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      const drones = await repo.listDrones(req.user!.jurisdiction || config.JURISDICTION);
      res.json({ success: true, drones });
    }
  );

  router.get(
    '/v1/drones/:id',
    requireRole('police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      const drone = await repo.getDroneById(req.params.id);
      if (!drone) {
        res.status(404).json({ error: 'Drone not found' });
        return;
      }
      res.json({ success: true, drone });
    }
  );

  return router;
}
