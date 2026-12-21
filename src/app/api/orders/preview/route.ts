import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { previewOrderService } from '@/domain/orders';

export async function POST(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const body = await req.json().catch(() => ({}));
    const preview = await previewOrderService(user.id, body.addressId, body.extraConstraints);
    return NextResponse.json(preview);
  } catch (err: any) {
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
