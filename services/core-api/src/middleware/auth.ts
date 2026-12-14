import type { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';

export type UserRole = 'civilian' | 'police' | 'operator' | 'supervisor' | 'admin';

export interface AuthClaims {
  sub: string;
  role: UserRole;
  jurisdiction: string;
}

declare global {
  namespace Express {
    interface Request {
      user?: AuthClaims;
    }
  }
}

export function createAuthMiddleware(jwtSecret: string) {
  function authenticate(req: Request, res: Response, next: NextFunction) {
    const header = req.header('authorization');
    if (!header || !header.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Authentication required' });
      return;
    }

    const token = header.slice('Bearer '.length).trim();
    try {
      const decoded = jwt.verify(token, jwtSecret) as AuthClaims;
      if (!decoded.sub || !decoded.role) {
        res.status(401).json({ error: 'Invalid token claims' });
        return;
      }
      req.user = decoded;
      next();
    } catch {
      res.status(401).json({ error: 'Invalid or expired token' });
    }
  }

  function requireRole(...allowed: UserRole[]) {
    return (req: Request, res: Response, next: NextFunction) => {
      authenticate(req, res, () => {
        if (!req.user || !allowed.includes(req.user.role)) {
          res.status(403).json({ error: 'Insufficient role permissions' });
          return;
        }
        next();
      });
    };
  }

  return { authenticate, requireRole };
}
