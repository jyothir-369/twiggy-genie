import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { cancelOrderService } from '@/domain/orders';
import { logToolAudit } from '@/mcp/audit';
import { DomainError } from '@/lib/errors';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const start = Date.now();
  let user: any = null;
  let body: any = {};
  const { id } = await params;
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    body = await req.json().catch(() => ({}));
    const cancelled = await cancelOrderService(user.id, id, body.reason);
    const latency = Date.now() - start;
    await logToolAudit(user?.id || null, 'rest', 'cancelOrder', { orderId: id, reason: body.reason }, 'ok', undefined, latency);
    return NextResponse.json(cancelled);
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : code === 'NOT_FOUND' ? 404 : code === 'ORDER_NOT_CANCELLABLE' ? 409 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'cancelOrder', { orderId: id }, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
