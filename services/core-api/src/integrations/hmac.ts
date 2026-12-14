import crypto from 'node:crypto';

export const MAX_WEBHOOK_AGE_SECONDS = 300; // 5 minutes

export function signWebhookPayload(secret: string, timestampSec: string, rawBody: string): string {
  const mac = crypto
    .createHmac('sha256', secret)
    .update(`${timestampSec}.${rawBody}`, 'utf8')
    .digest('hex');
  return `sha256=${mac}`;
}

export function verifyWebhookSignature(params: {
  secret: string;
  timestampHeader: string | undefined;
  signatureHeader: string | undefined;
  rawBody: string;
  nowMs?: number;
}): { ok: boolean; reason?: string } {
  const { secret, timestampHeader, signatureHeader, rawBody, nowMs = Date.now() } = params;

  if (!timestampHeader || !signatureHeader) {
    return { ok: false, reason: 'Missing X-Nirai-Timestamp or X-Nirai-Signature header' };
  }

  const tsSec = Number(timestampHeader);
  if (!Number.isFinite(tsSec) || tsSec <= 0) {
    return { ok: false, reason: 'Invalid X-Nirai-Timestamp' };
  }

  const ageSec = Math.abs(Math.floor(nowMs / 1000) - tsSec);
  if (ageSec > MAX_WEBHOOK_AGE_SECONDS) {
    return { ok: false, reason: 'Webhook timestamp outside 5-minute replay window' };
  }

  const expected = signWebhookPayload(secret, timestampHeader, rawBody);
  const actualBuf = Buffer.from(signatureHeader, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return { ok: false, reason: 'Invalid HMAC-SHA256 signature' };
  }

  return { ok: true };
}
