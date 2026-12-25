import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { addToCartService } from '@/domain/cart';
import { logToolAudit } from '@/mcp/audit';
import { DomainError } from '@/lib/errors';

export async function POST(req: Request) {
  const start = Date.now();
  let user: any = null;
  let body: any = {};
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    body = await req.json().catch(() => ({}));
    const { dishId, quantity, mode, replace_cart } = body;

    if (!dishId) {
      throw new DomainError('VALIDATION', 'dishId is required.');
    }

    const updatedCart = await addToCartService(user.id, dishId, quantity !== undefined ? quantity : 1, mode || 'add', replace_cart || false);
    const latency = Date.now() - start;
    await logToolAudit(user?.id || null, 'rest', 'addToCart', body, 'ok', undefined, latency);
    return NextResponse.json(updatedCart);
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'addToCart', body, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message, hint: err.hint } }, { status });
  }
}
