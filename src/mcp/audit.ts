import { db } from '@/db/client';
import { toolAuditLog } from '@/db/schema';
import crypto from 'crypto';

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
    await db.insert(toolAuditLog).values({
      id: crypto.randomUUID(),
      userId,
      source,
      tool,
      args,
      outcome,
      errorCode: errorCode || null,
      latencyMs: latencyMs || null,
    });
  } catch (e) {
    console.error('Failed to write tool audit log:', e);
  }
}
