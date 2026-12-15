import jwt, { type JwtPayload } from 'jsonwebtoken';

const FIREBASE_CERT_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

export interface FirebasePhoneIdentity {
  uid: string;
  phoneNumber: string;
}

type FirebaseClaims = JwtPayload & {
  phone_number?: string;
  firebase?: { sign_in_provider?: string };
};

type CertificateSet = { keys: Record<string, string>; expiresAt: number };

export function createFirebasePhoneTokenVerifier(
  fetcher: typeof fetch = fetch
): (idToken: string, projectId: string) => Promise<FirebasePhoneIdentity> {
  let cached: CertificateSet | null = null;

  async function getCertificates(forceRefresh = false): Promise<Record<string, string>> {
    if (!forceRefresh && cached && cached.expiresAt > Date.now()) return cached.keys;

    const response = await fetcher(FIREBASE_CERT_URL, { headers: { accept: 'application/json' } });
    if (!response.ok) throw new Error('Firebase signing certificates are unavailable');

    const keys = (await response.json()) as Record<string, string>;
    const maxAge = Number(/max-age=(\d+)/i.exec(response.headers.get('cache-control') ?? '')?.[1] ?? 300);
    cached = { keys, expiresAt: Date.now() + Math.max(60, maxAge) * 1000 };
    return keys;
  }

  return async (idToken, projectId) => {
    const decoded = jwt.decode(idToken, { complete: true });
    if (!decoded || typeof decoded === 'string' || decoded.header.alg !== 'RS256' || !decoded.header.kid) {
      throw new Error('Invalid Firebase ID token header');
    }

    let certificates = await getCertificates();
    let publicKey = certificates[decoded.header.kid];
    if (!publicKey) {
      certificates = await getCertificates(true);
      publicKey = certificates[decoded.header.kid];
    }
    if (!publicKey) throw new Error('Unknown Firebase ID token signing key');

    const claims = jwt.verify(idToken, publicKey, {
      algorithms: ['RS256'],
      audience: projectId,
      issuer: `https://securetoken.google.com/${projectId}`,
      clockTolerance: 5
    }) as FirebaseClaims;

    if (
      !claims.sub ||
      !claims.phone_number ||
      !/^\+[1-9]\d{6,14}$/.test(claims.phone_number) ||
      claims.firebase?.sign_in_provider !== 'phone'
    ) {
      throw new Error('Firebase token is not a verified phone-auth session');
    }

    return { uid: claims.sub, phoneNumber: claims.phone_number };
  };
}

export const verifyFirebasePhoneIdToken = createFirebasePhoneTokenVerifier();
