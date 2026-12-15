import crypto from 'node:crypto';
import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import type { AppConfig } from '../config.js';
import type { UserRole } from '../middleware/auth.js';
import type { CoreRepository } from '../repos/types.js';
import { sha256Hex, verifyPassword, verifyTotpCode } from '../security/crypto.js';
import { verifyFirebasePhoneIdToken, type FirebasePhoneIdentity } from '../security/firebaseIdToken.js';

const otpRequestSchema = z.object({
  phone: z.string().trim().min(7).max(20),
  displayName: z.string().trim().min(1).max(120).optional()
});

const otpVerifySchema = z.object({
  phone: z.string().trim().min(7).max(20),
  code: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  name: z.string().trim().min(1).max(120).optional()
});

const operatorLoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
  totpCode: z.string().trim().optional()
});

const grantRoleSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(['civilian', 'police', 'operator', 'supervisor', 'admin']),
  badgeId: z.string().trim().min(2).max(64).optional()
});

export function createAuthRouter(
  config: AppConfig,
  repo: CoreRepository,
  requireRole: (...roles: UserRole[]) => any,
  verifyFirebasePhone: (idToken: string, projectId: string) => Promise<FirebasePhoneIdentity> = verifyFirebasePhoneIdToken
) {
  const router = Router();

  function signUserToken(user: { id: string; role: UserRole; jurisdiction: string }) {
    return jwt.sign(
      { sub: user.id, role: user.role, jurisdiction: user.jurisdiction },
      config.JWT_SECRET,
      { expiresIn: '1h' }
    );
  }

  router.post('/v1/auth/firebase/session', async (req, res) => {
    const authorization = req.header('authorization');
    const idToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
    if (!idToken) {
      res.status(401).json({ error: 'Firebase ID token is required' });
      return;
    }

    let identity: FirebasePhoneIdentity;
    try {
      identity = await verifyFirebasePhone(idToken, config.FIREBASE_PROJECT_ID);
    } catch {
      res.status(401).json({ error: 'Firebase phone verification failed or expired' });
      return;
    }

    const parsed = z.object({ displayName: z.string().trim().min(1).max(120).optional() }).safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid profile information' });
      return;
    }

    // The Firebase ID token proves only the verified phone number. Roles are loaded from
    // the Core API database; a new phone identity receives the least-privileged role.
    const user = (await repo.findUserByPhone(identity.phoneNumber)) ?? await repo.createCivilianUser({
      phone: identity.phoneNumber,
      displayName: parsed.data.displayName || 'Civilian User',
      jurisdiction: config.JURISDICTION
    });

    res.json({
      success: true,
      token: signUserToken(user),
      user: {
        id: user.id,
        phone: user.phone,
        name: user.displayName,
        role: user.role,
        badgeId: user.badgeId,
        policeIdVerified: user.policeIdVerified,
        jurisdiction: user.jurisdiction
      }
    });
  });

  router.post('/v1/auth/otp/request', async (req, res) => {
    const parsed = otpRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid phone number', details: parsed.error.flatten() });
      return;
    }

    const code = crypto.randomInt(100000, 1000000).toString();
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000);
    const challenge = await repo.createOtpChallenge({
      phone: parsed.data.phone,
      codeHash: sha256Hex(code),
      expiresAt
    });

    res.json({
      success: true,
      reqId: challenge.id,
      expiresInSeconds: 300,
      ...(config.NODE_ENV !== 'production' ? { devOtp: code } : {})
    });
  });

  router.post('/v1/auth/otp/verify', async (req, res) => {
    const parsed = otpVerifySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid OTP payload', details: parsed.error.flatten() });
      return;
    }

    const challenge = await repo.getLatestOtpChallenge(parsed.data.phone);
    if (!challenge || challenge.consumedAt || challenge.expiresAt.getTime() < Date.now()) {
      res.status(401).json({ error: 'OTP missing or expired' });
      return;
    }

    if (challenge.attempts >= 5) {
      res.status(429).json({ error: 'Maximum OTP attempts exceeded; request a new code' });
      return;
    }

    const submittedHash = Buffer.from(sha256Hex(parsed.data.code), 'utf8');
    const expectedHash = Buffer.from(challenge.codeHash, 'utf8');
    if (submittedHash.length !== expectedHash.length || !crypto.timingSafeEqual(submittedHash, expectedHash)) {
      await repo.incrementOtpAttempts(challenge.id);
      res.status(401).json({ error: 'Invalid OTP code' });
      return;
    }

    await repo.consumeOtpChallenge(challenge.id);

    // Role is ALWAYS resolved server-side from the database; client-supplied role is ignored.
    let user = await repo.findUserByPhone(parsed.data.phone);
    if (!user) {
      user = await repo.createCivilianUser({
        phone: parsed.data.phone,
        displayName: parsed.data.name || 'Civilian User',
        jurisdiction: config.JURISDICTION
      });
    }

    const token = signUserToken(user);
    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        phone: user.phone,
        name: user.displayName,
        role: user.role,
        badgeId: user.badgeId,
        policeIdVerified: user.policeIdVerified,
        jurisdiction: user.jurisdiction
      }
    });
  });

  router.post('/v1/auth/operator/login', async (req, res) => {
    const parsed = operatorLoginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid login payload' });
      return;
    }

    if (config.TOTP_ENABLED && (!parsed.data.totpCode || !/^\d{6}$/.test(parsed.data.totpCode))) {
      res.status(400).json({ error: 'Invalid login payload' });
      return;
    }

    const user = await repo.findUserByEmail(parsed.data.email);
    if (
      !user ||
      !['operator', 'supervisor', 'admin'].includes(user.role) ||
      !user.passwordHash ||
      (config.TOTP_ENABLED && !user.totpSecret)
    ) {
      res.status(401).json({ error: config.TOTP_ENABLED ? 'Invalid credentials or TOTP' : 'Invalid credentials' });
      return;
    }

    if (!verifyPassword(parsed.data.password, user.passwordHash)) {
      res.status(401).json({ error: config.TOTP_ENABLED ? 'Invalid credentials or TOTP' : 'Invalid credentials' });
      return;
    }

    if (config.TOTP_ENABLED && (!user.totpSecret || !parsed.data.totpCode || !verifyTotpCode(user.totpSecret, parsed.data.totpCode))) {
      res.status(401).json({ error: 'Invalid credentials or TOTP' });
      return;
    }

    const token = signUserToken(user);
    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        email: user.email,
        name: user.displayName,
        role: user.role,
        jurisdiction: user.jurisdiction
      }
    });
  });

  router.post('/v1/admin/users/grant-role', requireRole('admin'), async (req, res) => {
    const parsed = grantRoleSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role grant payload', details: parsed.error.flatten() });
      return;
    }

    const updated = await repo.grantUserRole({
      userId: parsed.data.userId,
      role: parsed.data.role,
      badgeId: parsed.data.badgeId,
      policeIdVerified: parsed.data.role === 'police' || parsed.data.role === 'operator' || parsed.data.role === 'supervisor' || parsed.data.role === 'admin'
    });

    if (!updated) {
      res.status(404).json({ error: 'User not found' });
      return;
    }

    res.json({
      success: true,
      user: {
        id: updated.id,
        phone: updated.phone,
        name: updated.displayName,
        role: updated.role,
        badgeId: updated.badgeId,
        policeIdVerified: updated.policeIdVerified
      }
    });
  });

  return router;
}
