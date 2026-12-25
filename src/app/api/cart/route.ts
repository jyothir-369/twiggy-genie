import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { getCartWithItemsService, clearCartService } from '@/domain/cart';
import { logToolAudit } from '@/mcp/audit';
import { DomainError } from '@/lib/errors';

export async function GET(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const cart = await getCartWithItemsService(user.id);
    return NextResponse.json(cart);
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}

export async function DELETE(req: Request) {
  const start = Date.now();
  let user: any = null;
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    if (!user) {
      throw new DomainError('UNAUTHENTICATED', 'Authentication required.');
    }
    const result = await clearCartService(user.id);
    const latency = Date.now() - start;
    await logToolAudit(user.id, 'rest', 'clearCart', null, 'ok', undefined, latency);
    return NextResponse.json(result);
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'UNAUTHENTICATED';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'clearCart', null, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
