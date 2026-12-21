import crypto from 'crypto';
import { env } from '@/lib/env';

export function generateConfirmationId(userId: string, cartHash: string): string {
  const rand = crypto.randomBytes(16).toString('base64url');
  const mac = crypto
    .createHmac('sha256', env.CONFIRM_HMAC_SECRET)
    .update(`${rand}|${userId}|${cartHash}`)
    .digest()
    .subarray(0, 16)
    .toString('base64url');
  return `cnf_${rand}.${mac}`;
}

export function verifyConfirmationId(confirmationId: string, userId: string, cartHash: string): boolean {
  if (!confirmationId || !confirmationId.startsWith('cnf_')) return false;
  const parts = confirmationId.substring(4).split('.');
  if (parts.length !== 2) return false;
  const [rand, expectedMac] = parts;
  const mac = crypto
    .createHmac('sha256', env.CONFIRM_HMAC_SECRET)
    .update(`${rand}|${userId}|${cartHash}`)
    .digest()
    .subarray(0, 16)
    .toString('base64url');
  try {
    return crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(expectedMac));
  } catch {
    return false;
  }
}

export function generateConfirmationToken(userId: string, cartHash: string): { confirmationId: string; hash: string } {
  const confirmationId = generateConfirmationId(userId, cartHash);
  return { confirmationId, hash: confirmationId };
}

export function verifyConfirmationToken(userId: string, cartHash: string, confirmationId: string, expectedHash: string): boolean {
  return verifyConfirmationId(confirmationId, userId, cartHash);
}
