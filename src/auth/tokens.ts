import crypto from 'crypto';
import { nanoid } from 'nanoid';

export function generateApiToken(): { rawToken: string; tokenHash: string } {
  const nano = nanoid(32);
  const rawToken = `twg_${nano}`;
  const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
  return { rawToken, tokenHash };
}

export function hashApiToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}
