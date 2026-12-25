import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { placeOrderService } from '@/domain/orders';
import { db } from '@/db/client';
import { orders } from '@/db/schema';
import { eq } from 'drizzle-orm';
import { logToolAudit } from '@/mcp/audit';
import { DomainError } from '@/lib/errors';

export async function GET(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const userOrders = await db.select().from(orders).where(eq(orders.userId, user.id));
    return NextResponse.json({ orders: userOrders });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}

export async function POST(req: Request) {
  const start = Date.now();
  let user: any = null;
  let body: any = {};
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    body = await req.json().catch(() => ({}));
    const confirmationId = body.confirmationId || body.confirmation_id;
    const acknowledged = body.acknowledged;

    if (!confirmationId) {
      throw new DomainError('CONFIRMATION_INVALID', 'confirmationId is required to place an order. Run preview first.');
    }

    const order = await placeOrderService(user.id, confirmationId, acknowledged);
    const latency = Date.now() - start;
    await logToolAudit(user?.id || null, 'rest', 'placeOrder', { confirmationId, ackMode: (order as any).ack_mode }, 'ok', undefined, latency);
    return NextResponse.json(order);
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'placeOrder', body, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
