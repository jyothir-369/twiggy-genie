import { DomainError } from './errors';
import crypto from 'crypto';

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();

export function checkRateLimit(key: string, limit: number = 60, windowMs: number = 60000) {
  const now = Date.now();
  let record = rateLimitMap.get(key);

  if (!record || now > record.resetAt) {
    record = { count: 1, resetAt: now + windowMs };
    rateLimitMap.set(key, record);
    return;
  }

  record.count++;
  if (record.count > limit) {
    throw new DomainError('RATE_LIMITED', 'Rate limit exceeded. Please try again later.');
  }
}

export function hasEvalBypass(req: Request): boolean {
  const h = req.headers.get('x-eval-bypass');
  const s = process.env.EVAL_SECRET;
  if (!h || !s || h.length !== s.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(h), Buffer.from(s));
  } catch {
    return false;
  }
}
