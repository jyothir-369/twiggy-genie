import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { placeOrderService } from '@/domain/orders';

export async function POST(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const body = await req.json();
    const confirmationId = body.confirmationId || body.confirmation_id;
    const acknowledged = body.acknowledged;

    if (!confirmationId) {
      return NextResponse.json({ error: { code: 'CONFIRMATION_INVALID', message: 'confirmationId is required to place an order. Run preview first.' } }, { status: 400 });
    }

    const order = await placeOrderService(user.id, confirmationId, acknowledged);
    return NextResponse.json(order);
  } catch (err: any) {
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
