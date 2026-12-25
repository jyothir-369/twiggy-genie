import { db } from '@/db/client';
import { toolAuditLog } from '@/db/schema';
import crypto from 'crypto';

export function redactSensitive(obj: any): any {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') {
    if (
      obj.startsWith('cnf_') ||
      obj.length > 64 ||
      obj.includes('sk-') ||
      obj.includes('Bearer ') ||
      /sk-[a-zA-Z0-9_-]+/i.test(obj) ||
      /cnf_[a-zA-Z0-9_-]+/i.test(obj) ||
      /bearer\s+[a-zA-Z0-9._-]+/i.test(obj) ||
      /password/i.test(obj) ||
      /secret/i.test(obj)
    ) {
      return '[REDACTED]';
    }
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(redactSensitive);
  }
  if (typeof obj === 'object') {
    const sensitiveKeys = [
      'confirmationid', 'confirmation_id', 'token', 'tokenhash', 'token_hash',
      'password', 'passwordhash', 'password_hash', 'authorization', 'cookie',
      'messages', 'prompt', 'secret', 'apikey', 'api_key', 'credential',
      'auth', 'privatekey', 'private_key', 'secretkey', 'secret_key'
    ];
    const redacted: Record<string, any> = {};
    for (const [key, val] of Object.entries(obj)) {
      const lowerKey = key.toLowerCase();
      if (sensitiveKeys.some(sk => lowerKey.includes(sk))) {
        redacted[key] = '[REDACTED]';
      } else {
        redacted[key] = redactSensitive(val);
      }
    }
    return redacted;
  }
  return obj;
}

export async function logToolAudit(
  userId: string | null,
  source: 'mcp' | 'rest' | 'genie',
  tool: string,
  args: any,
  outcome: 'ok' | 'blocked' | 'error',
  errorCode?: string,
  latencyMs?: number
) {
  try {
    const safeArgs = redactSensitive(args);
    await db.insert(toolAuditLog).values({
      id: crypto.randomUUID(),
      userId,
      source,
      tool,
      args: safeArgs,
      outcome,
      errorCode: errorCode || null,
      latencyMs: latencyMs || null,
    });
  } catch (e) {
    console.error('Failed to write tool audit log');
  }
}
