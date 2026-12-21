import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { trackOrderService } from '@/domain/orders';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await resolveUserFromRequest(req);
    const { id } = await params;
    const order = await trackOrderService(user.id, id);
    return NextResponse.json(order);
  } catch (err: any) {
    const code = err.code || 'NOT_FOUND';
    const status = code === 'UNAUTHENTICATED' ? 401 : code === 'NOT_FOUND' ? 404 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
