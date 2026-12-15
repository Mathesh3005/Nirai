import crypto from 'node:crypto';

export interface ApprovalKeyPair {
  publicKeyId: string;
  publicKeyPem: string;
  privateKeyPem: string;
}

export function loadOrGenerateApprovalKeyPair(env: NodeJS.ProcessEnv = process.env): ApprovalKeyPair {
  const pub = env.APPROVAL_PUBLIC_KEY_PEM;
  const priv = env.APPROVAL_PRIVATE_KEY_PEM;
  const configuredKeyId = env.APPROVAL_PUBLIC_KEY_ID;

  if (pub && priv) {
    return {
      publicKeyId: configuredKeyId || 'nirai-gate-ed25519-v1',
      publicKeyPem: pub.replace(/\\n/g, '\n'),
      privateKeyPem: priv.replace(/\\n/g, '\n')
    };
  }

  if (env.NODE_ENV === 'production' && env.ALLOW_EPHEMERAL_APPROVAL_KEYS !== 'true') {
    throw new Error('APPROVAL_PUBLIC_KEY_PEM and APPROVAL_PRIVATE_KEY_PEM are required in production');
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' }
  });

  return {
    // Ephemeral keys are intended only for temporary/test deployments. They rotate on
    // each Render restart, so previously issued mission approvals become invalid.
    publicKeyId: configuredKeyId || `nirai-gate-ephemeral-${crypto.randomUUID()}`,
    publicKeyPem: publicKey,
    privateKeyPem: privateKey
  };
}

export function canonicalApprovalMessage(params: {
  approvalId: string;
  missionId: string;
  droneId: string;
  commandId: string;
  commandType: string;
  operatorId: string;
  issuedAt: string;
  expiresAt: string;
  airspaceWeatherHash: string;
}): string {
  return [
    params.approvalId,
    params.missionId,
    params.droneId,
    params.commandId,
    params.commandType,
    params.operatorId,
    params.issuedAt,
    params.expiresAt,
    params.airspaceWeatherHash
  ].join('|');
}

export function signApproval(
  params: Parameters<typeof canonicalApprovalMessage>[0],
  privateKeyPem: string
): string {
  const msg = Buffer.from(canonicalApprovalMessage(params), 'utf8');
  return crypto.sign(null, msg, privateKeyPem).toString('base64');
}

export function verifyApprovalSignature(
  params: Parameters<typeof canonicalApprovalMessage>[0],
  signatureBase64: string,
  publicKeyPem: string
): boolean {
  try {
    const msg = Buffer.from(canonicalApprovalMessage(params), 'utf8');
    const sig = Buffer.from(signatureBase64, 'base64');
    return crypto.verify(null, msg, publicKeyPem, sig);
  } catch {
    return false;
  }
}
