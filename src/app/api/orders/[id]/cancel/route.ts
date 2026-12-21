import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { cancelOrderService } from '@/domain/orders';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await resolveUserFromRequest(req);
    const { id } = await params;
    const body = await req.json().catch(() => ({}));
    const cancelled = await cancelOrderService(user.id, id, body.reason);
    return NextResponse.json(cancelled);
  } catch (err: any) {
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : code === 'NOT_FOUND' ? 404 : code === 'ORDER_NOT_CANCELLABLE' ? 409 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
