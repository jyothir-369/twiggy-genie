import crypto from 'crypto';
import { env } from '@/lib/env';

export function generateConfirmationToken(userId: string, cartHash: string): { confirmationId: string; hash: string } {
  const nonce = crypto.randomBytes(16).toString('hex');
  const confirmationId = `twc_${nonce}`;
  const hash = crypto
    .createHmac('sha256', env.CONFIRM_HMAC_SECRET)
    .update(`${userId}:${cartHash}:${confirmationId}`)
    .digest('hex');
  return { confirmationId, hash };
}

export function verifyConfirmationToken(userId: string, cartHash: string, confirmationId: string, expectedHash: string): boolean {
  const hash = crypto
    .createHmac('sha256', env.CONFIRM_HMAC_SECRET)
    .update(`${userId}:${cartHash}:${confirmationId}`)
    .digest('hex');
  return crypto.timingSafeEqual(Buffer.from(hash), Buffer.from(expectedHash));
}
