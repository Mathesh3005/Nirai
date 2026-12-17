import crypto from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import {
  ForbiddenTransitionError,
  InvalidTransitionError
} from '../domain/caseStateMachine.js';
import type { UserRole } from '../middleware/auth.js';
import type { CoreRepository } from '../repos/types.js';
import { haversineKm } from '../security/crypto.js';

const sosSchema = z.object({
  idempotencyKey: z.string().trim().min(4).max(128).optional(),
  caseId: z.string().trim().min(4).max(128).optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  address: z.string().trim().max(300).optional(),
  reporterName: z.string().trim().max(120).optional(),
  reporterPhone: z.string().trim().max(20).optional(),
  severityScore: z.number().int().min(1).max(5).optional()
});

const verifyCaseSchema = z.object({
  isFalseAlarm: z.boolean().default(false),
  notes: z.string().trim().min(1).max(500).optional()
});

const assignCaseSchema = z.object({
  officerUserId: z.string().uuid()
});

const requestDroneSchema = z.object({
  pilotInCommand: z.string().trim().min(2).max(120)
});

const cancelCaseSchema = z.object({
  reason: z.string().trim().max(300).optional()
});

const resolveCaseSchema = z.object({
  notes: z.string().trim().min(1).max(500).default('Resolved by responder.')
});

function handleTransitionError(res: any, err: unknown) {
  if (err instanceof InvalidTransitionError) {
    res.status(409).json({ error: err.message });
    return;
  }
  if (err instanceof ForbiddenTransitionError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof Error && 'statusCode' in err) {
    const statusCode = Number((err as Error & { statusCode: unknown }).statusCode);
    res.status(statusCode).json({ error: err.message });
    return;
  }
  throw err;
}

export function createCasesRouter(
  config: AppConfig,
  repo: CoreRepository,
  authenticate: any,
  requireRole: (...roles: UserRole[]) => any,
  broadcast: (type: string, payload: unknown) => void
) {
  const router = Router();
  // Volatile, explicitly simulated feedback for the local demo UI. This is kept
  // separate from CaseStatus: it is never evidence of a real aircraft launch.
  const simulatedDroneDispatches = new Map<string, { state: 'drone_dispatched'; simulated: true; updatedAt: string }>();

  router.post(
    '/v1/sos',
    requireRole('civilian', 'police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = sosSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid SOS payload', details: parsed.error.flatten() });
        return;
      }

      const actor = req.user!;
      const user = await repo.findUserById(actor.sub);
      const idempotencyKey =
        parsed.data.idempotencyKey ||
        parsed.data.caseId ||
        req.header('idempotency-key') ||
        crypto.randomUUID();

      const { caseRecord, created } = await repo.createOrGetSosCase({
        jurisdiction: actor.jurisdiction || config.JURISDICTION,
        idempotencyKey,
        reporterUserId: actor.sub,
        reporterName: parsed.data.reporterName || user?.displayName || 'Citizen',
        reporterPhone: parsed.data.reporterPhone || user?.phone || '',
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        address: parsed.data.address || 'Location reported via GPS',
        severityScore: parsed.data.severityScore ?? 5
      });

      if (created) {
        broadcast('CASE_CREATED', caseRecord);
      }

      res.status(created ? 201 : 200).json({
        success: true,
        idempotentReplay: !created,
        case: caseRecord,
        caseId: caseRecord.id
      });
    }
  );

  router.get('/v1/cases', requireRole('police', 'operator', 'supervisor', 'admin'), async (req, res) => {
    const cases = await repo.listCases(req.user!.jurisdiction || config.JURISDICTION);
    res.json({ success: true, cases });
  });

  router.get('/v1/cases/:id', authenticate, async (req, res) => {
    const caseRecord = await repo.getCaseById(req.params.id);
    if (!caseRecord) {
      res.status(404).json({ error: 'Case not found' });
      return;
    }

    if (req.user!.role === 'civilian' && caseRecord.reporterUserId !== req.user!.sub) {
      res.status(403).json({ error: 'Civilians may only inspect their own SOS cases' });
      return;
    }

    const assignedOfficer = caseRecord.assignedOfficerUserId
      ? await repo.getOfficerByUserId(caseRecord.assignedOfficerUserId)
      : null;

    res.json({
      success: true,
      case: caseRecord,
      simulation: simulatedDroneDispatches.get(caseRecord.id) ?? null,
      assignedOfficer,
      drone: null
    });
  });

  router.post(
    '/v1/cases/:id/simulate-drone-dispatch',
    requireRole('operator', 'supervisor', 'admin'),
    async (req, res) => {
      // This endpoint is intentionally unavailable outside local development.
      // It creates UI feedback only; it does not change case status or publish MQTT.
      if (config.NODE_ENV !== 'development') {
        res.status(404).json({ error: 'Not found' });
        return;
      }
      const caseRecord = await repo.getCaseById(req.params.id);
      if (!caseRecord) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }
      if (caseRecord.status === 'false_alarm' || caseRecord.status === 'resolved') {
        res.status(409).json({ error: 'Cannot simulate a drone dispatch for a closed case' });
        return;
      }
      const simulation = {
        state: 'drone_dispatched' as const,
        simulated: true as const,
        updatedAt: new Date().toISOString()
      };
      simulatedDroneDispatches.set(caseRecord.id, simulation);
      broadcast('CASE_SIMULATION_UPDATED', { caseId: caseRecord.id, simulation });
      res.json({ success: true, simulation });
    }
  );

  router.post(
    '/v1/cases/:id/verify',
    requireRole('operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = verifyCaseSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid verification payload' });
        return;
      }

      try {
        const nextStatus = parsed.data.isFalseAlarm ? 'false_alarm' : 'verifying';
        const updated = await repo.transitionCase({
          caseId: req.params.id,
          actorUserId: req.user!.sub,
          actorRole: req.user!.role,
          nextStatus,
          action: parsed.data.isFalseAlarm ? 'CASE_VERIFIED_FALSE_ALARM' : 'CASE_VERIFIED_VALID',
          notes:
            parsed.data.notes ||
            (parsed.data.isFalseAlarm
              ? 'Marked false alarm by control room operator.'
              : 'Verified emergency by control room operator call-back.')
        });
        broadcast('CASE_UPDATED', updated);
        res.json({ success: true, case: updated });
      } catch (err) {
        handleTransitionError(res, err);
      }
    }
  );

  router.post(
    '/v1/cases/:id/assign',
    requireRole('operator', 'supervisor', 'admin', 'police'),
    async (req, res) => {
      const parsed = assignCaseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid officer assignment payload' });
        return;
      }

      const officer = await repo.getOfficerByUserId(parsed.data.officerUserId);
      if (!officer || !officer.onDuty) {
        res.status(409).json({ error: 'Officer must exist and be on duty to receive an assignment' });
        return;
      }

      const caseRecord = await repo.getCaseById(req.params.id);
      if (!caseRecord) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }

      const distKm = officer.location
        ? haversineKm(caseRecord.location.lat, caseRecord.location.lng, officer.location.lat, officer.location.lng)
        : 1.5;
      const etaSeconds = Math.max(60, Math.round(distKm * 120));

      try {
        const updated = await repo.transitionCase({
          caseId: req.params.id,
          actorUserId: req.user!.sub,
          actorRole: req.user!.role,
          nextStatus: 'unit_assigned',
          action: 'OFFICER_ASSIGNED',
          assignedOfficer: {
            userId: officer.userId,
            name: officer.name,
            etaSeconds
          },
          payload: { officerUserId: officer.userId, etaSeconds }
        });
        broadcast('CASE_UPDATED', updated);
        res.json({ success: true, case: updated });
      } catch (err) {
        handleTransitionError(res, err);
      }
    }
  );

  router.post(
    '/v1/cases/:id/request-drone',
    requireRole('operator', 'supervisor', 'admin', 'police'),
    async (req, res) => {
      const parsed = requestDroneSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'pilotInCommand is required to request drone support' });
        return;
      }

      try {
        const updated = await repo.transitionCase({
          caseId: req.params.id,
          actorUserId: req.user!.sub,
          actorRole: req.user!.role,
          nextStatus: 'drone_requested',
          action: 'DRONE_SUPPORT_REQUESTED',
          payload: { pilotInCommand: parsed.data.pilotInCommand }
        });
        broadcast('CASE_UPDATED', updated);
        res.json({ success: true, case: updated });
      } catch (err) {
        handleTransitionError(res, err);
      }
    }
  );

  router.post('/v1/cases/:id/cancel', authenticate, async (req, res) => {
    const parsed = cancelCaseSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid cancel payload' });
      return;
    }

    try {
      const updated = await repo.transitionCase({
        caseId: req.params.id,
        actorUserId: req.user!.sub,
        actorRole: req.user!.role,
        nextStatus: 'false_alarm',
        action: 'CASE_CANCELLED',
        cancelledBy: req.user!.role === 'civilian' ? 'civilian' : req.user!.role,
        notes: parsed.data.reason || `Cancelled by ${req.user!.role}`
      });
      broadcast('CASE_UPDATED', updated);
      res.json({ success: true, case: updated });
    } catch (err) {
      handleTransitionError(res, err);
    }
  });

  router.post(
    '/v1/cases/:id/resolve',
    requireRole('operator', 'supervisor', 'admin', 'police'),
    async (req, res) => {
      const parsed = resolveCaseSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid resolve payload' });
        return;
      }

      try {
        const updated = await repo.transitionCase({
          caseId: req.params.id,
          actorUserId: req.user!.sub,
          actorRole: req.user!.role,
          nextStatus: 'resolved',
          action: 'CASE_RESOLVED',
          notes: parsed.data.notes
        });
        broadcast('CASE_UPDATED', updated);
        res.json({ success: true, case: updated });
      } catch (err) {
        handleTransitionError(res, err);
      }
    }
  );

  return router;
}
