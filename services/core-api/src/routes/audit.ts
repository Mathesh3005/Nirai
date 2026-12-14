import { Router } from 'express';
import type { UserRole } from '../middleware/auth.js';
import type { CoreRepository } from '../repos/types.js';

export function createAuditRouter(
  repo: CoreRepository,
  requireRole: (...roles: UserRole[]) => any
) {
  const router = Router();

  router.get('/v1/audit/verify', requireRole('operator', 'supervisor', 'admin'), async (_req, res) => {
    const result = await repo.verifyAuditChain();
    res.json({ success: true, ...result });
  });

  return router;
}
