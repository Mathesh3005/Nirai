import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import { GateError, type createApprovalGate } from '../domain/approvalGate.js';
import type { UserRole } from '../middleware/auth.js';
import type { CoreRepository } from '../repos/types.js';

const createMissionSchema = z.object({
  caseId: z.string().uuid().optional(),
  droneId: z.string().trim().regex(/^[a-zA-Z0-9_-]+$/),
  commandType: z.enum(['goto', 'orbit']).default('goto'),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  altitudeM: z.number().min(5).max(500).default(40),
  speedMps: z.number().positive().max(100).default(10),
  pilotInCommand: z.string().trim().min(2).max(120)
});

const dispatchCaseSchema = z.object({
  droneId: z.string().trim().regex(/^[a-zA-Z0-9_-]+$/),
  pilotInCommand: z.string().trim().min(2).max(120),
  altitudeM: z.number().min(5).max(500).default(40),
  speedMps: z.number().positive().max(100).default(10)
});

const abortSchema = z.object({
  reason: z.string().trim().min(1).max(300).default('Operator aborted mission')
});

function handleGateError(res: any, err: unknown) {
  if (err instanceof GateError) {
    res.status(err.statusCode).json({ error: err.message, details: err.details });
    return;
  }
  if (err instanceof Error && 'statusCode' in err) {
    const code = Number((err as Error & { statusCode: unknown }).statusCode);
    res.status(code).json({ error: err.message });
    return;
  }
  throw err;
}

export function createMissionsRouter(
  config: AppConfig,
  repo: CoreRepository,
  gate: ReturnType<typeof createApprovalGate>,
  requireRole: (...roles: UserRole[]) => any
) {
  const router = Router();

  router.post(
    '/v1/missions',
    requireRole('operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = createMissionSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid mission payload', details: parsed.error.flatten() });
        return;
      }

      const mission = await repo.createMission({
        jurisdiction: req.user!.jurisdiction || config.JURISDICTION,
        caseId: parsed.data.caseId ?? null,
        droneId: parsed.data.droneId,
        commandType: parsed.data.commandType,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        altitudeM: parsed.data.altitudeM,
        speedMps: parsed.data.speedMps,
        pilotInCommand: parsed.data.pilotInCommand,
        createdBy: req.user!.sub
      });

      res.status(201).json({ success: true, mission });
    }
  );

  router.get(
    '/v1/missions',
    requireRole('police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      const missions = await repo.listMissions(req.user!.jurisdiction || config.JURISDICTION);
      res.json({ success: true, missions });
    }
  );

  router.get(
    '/v1/missions/:id',
    requireRole('police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      const mission = await repo.getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found' });
        return;
      }
      res.json({ success: true, mission });
    }
  );

  router.get(
    '/v1/missions/:id/preflight',
    requireRole('operator', 'supervisor', 'admin'),
    async (req, res) => {
      const mission = await repo.getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found' });
        return;
      }
      const preflight = await gate.preflightForMission(mission);
      res.json({ success: true, missionId: mission.id, preflight });
    }
  );

  router.post(
    '/v1/missions/:id/approve',
    requireRole('operator', 'supervisor', 'admin'),
    async (req, res) => {
      try {
        const result = await gate.approveMission({
          missionId: req.params.id,
          operatorId: req.user!.sub,
          operatorRole: req.user!.role
        });
        res.json({ success: true, ...result });
      } catch (err) {
        handleGateError(res, err);
      }
    }
  );

  router.post(
    '/v1/cases/:id/dispatch-drone',
    requireRole('operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = dispatchCaseSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid dispatch payload', details: parsed.error.flatten() });
        return;
      }

      const linkedCase = await repo.getCaseById(req.params.id);
      if (!linkedCase) {
        res.status(404).json({ error: 'Case not found' });
        return;
      }

      const mission = await repo.createMission({
        jurisdiction: req.user!.jurisdiction || config.JURISDICTION,
        caseId: linkedCase.id,
        droneId: parsed.data.droneId,
        commandType: 'goto',
        lat: linkedCase.location.lat,
        lng: linkedCase.location.lng,
        altitudeM: parsed.data.altitudeM,
        speedMps: parsed.data.speedMps,
        pilotInCommand: parsed.data.pilotInCommand,
        createdBy: req.user!.sub
      });

      try {
        const result = await gate.approveMission({
          missionId: mission.id,
          operatorId: req.user!.sub,
          operatorRole: req.user!.role
        });
        res.json({ success: true, ...result });
      } catch (err) {
        handleGateError(res, err);
      }
    }
  );

  router.post(
    '/v1/missions/:id/abort',
    requireRole('police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = abortSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid abort payload' });
        return;
      }
      const mission = await repo.getMissionById(req.params.id);
      if (!mission) {
        res.status(404).json({ error: 'Mission not found' });
        return;
      }

      try {
        const result = await gate.issueRecallCommand({
          droneId: mission.droneId,
          jurisdiction: mission.jurisdiction,
          operatorId: req.user!.sub,
          commandType: 'abort',
          missionId: mission.id,
          reason: parsed.data.reason
        });
        res.json({ success: true, ...result });
      } catch (err) {
        handleGateError(res, err);
      }
    }
  );

  router.post(
    '/v1/drones/:id/recall',
    requireRole('police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = abortSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid recall payload' });
        return;
      }

      try {
        const result = await gate.issueRecallCommand({
          droneId: req.params.id,
          jurisdiction: req.user!.jurisdiction || config.JURISDICTION,
          operatorId: req.user!.sub,
          commandType: 'return',
          reason: parsed.data.reason
        });
        res.json({ success: true, ...result });
      } catch (err) {
        handleGateError(res, err);
      }
    }
  );

  return router;
}
