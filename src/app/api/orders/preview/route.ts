import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { previewOrderService } from '@/domain/orders';
import { logToolAudit } from '@/mcp/audit';
import { DomainError } from '@/lib/errors';

export async function POST(req: Request) {
  const start = Date.now();
  let user: any = null;
  let body: any = {};
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    body = await req.json().catch(() => ({}));
    const preview = await previewOrderService(user.id, body.addressId, body.extraConstraints);
    const latency = Date.now() - start;
    await logToolAudit(user?.id || null, 'rest', 'previewOrder', body, 'ok', undefined, latency);
    return NextResponse.json(preview);
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'previewOrder', body, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
