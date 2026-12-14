import { Router } from 'express';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { UserRole } from '../middleware/auth.js';
import type { CoreRepository } from '../repos/types.js';

const locationSchema = z.object({
  userId: z.string().uuid().optional(),
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  onDuty: z.boolean().optional()
});

const dutySchema = z.object({
  onDuty: z.boolean()
});

const geoQuerySchema = z.object({
  lat: z.coerce.number().min(-90).max(90),
  lng: z.coerce.number().min(-180).max(180),
  radius: z.coerce.number().positive().max(50000).default(1000),
  role: z.enum(['police', 'civilian']).optional()
});

export function createOfficersRouter(
  config: AppConfig,
  repo: CoreRepository,
  requireRole: (...roles: UserRole[]) => any,
  broadcast: (type: string, payload: unknown) => void
) {
  const router = Router();

  router.post(
    '/v1/officers/location',
    requireRole('police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = locationSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid location payload' });
        return;
      }

      const targetUserId =
        req.user!.role === 'police' ? req.user!.sub : parsed.data.userId ?? req.user!.sub;

      const officer = await repo.upsertOfficerLocation({
        userId: targetUserId,
        jurisdiction: req.user!.jurisdiction || config.JURISDICTION,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        onDuty: parsed.data.onDuty
      });

      if (!officer) {
        res.status(404).json({ error: 'Officer record not found' });
        return;
      }

      broadcast('OFFICER_LOCATION_UPDATED', officer);
      res.json({ success: true, officer });
    }
  );

  router.post(
    '/v1/officers/:id/duty',
    requireRole('police', 'operator', 'supervisor', 'admin'),
    async (req, res) => {
      if (req.user!.role === 'police' && req.params.id !== req.user!.sub) {
        res.status(403).json({ error: 'Police officers can only update their own duty status' });
        return;
      }

      const parsed = dutySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid duty payload' });
        return;
      }

      const officer = await repo.setOfficerDuty(req.params.id, parsed.data.onDuty);
      if (!officer) {
        res.status(404).json({ error: 'Officer not found' });
        return;
      }

      broadcast('OFFICER_LOCATION_UPDATED', officer);
      res.json({ success: true, officer });
    }
  );

  router.get(
    '/v1/officers/nearby',
    requireRole('operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = geoQuerySchema.safeParse({
        lat: req.query.lat ?? 13.0827,
        lng: req.query.lng ?? 80.2707,
        radius: req.query.radius ?? 20000
      });
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid coordinates' });
        return;
      }

      const officers = await repo.findNearbyOnDutyOfficers({
        jurisdiction: req.user!.jurisdiction || config.JURISDICTION,
        lat: parsed.data.lat,
        lng: parsed.data.lng,
        radiusMeters: parsed.data.radius
      });

      res.json({ success: true, officers });
    }
  );

  router.get(
    '/v1/geo/nearby',
    requireRole('operator', 'supervisor', 'admin'),
    async (req, res) => {
      const parsed = geoQuerySchema.safeParse(req.query);
      if (!parsed.success) {
        res.status(400).json({ error: 'Invalid geo query parameters' });
        return;
      }

      const jurisdiction = req.user!.jurisdiction || config.JURISDICTION;
      const nearbyOfficers =
        !parsed.data.role || parsed.data.role === 'police'
          ? await repo.findNearbyOnDutyOfficers({
              jurisdiction,
              lat: parsed.data.lat,
              lng: parsed.data.lng,
              radiusMeters: parsed.data.radius
            })
          : [];

      const nearbyOptedInUsersCount =
        !parsed.data.role || parsed.data.role === 'civilian'
          ? await repo.countNearbyOptedInCivilians({
              jurisdiction,
              lat: parsed.data.lat,
              lng: parsed.data.lng,
              radiusMeters: parsed.data.radius
            })
          : 0;

      res.json({
        success: true,
        center: { lat: parsed.data.lat, lng: parsed.data.lng },
        radiusMeters: parsed.data.radius,
        nearbyOfficers,
        nearbyOptedInUsersCount
      });
    }
  );

  return router;
}
