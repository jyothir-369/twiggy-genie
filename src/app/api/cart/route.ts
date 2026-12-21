import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { getCartWithItemsService, clearCartService } from '@/domain/cart';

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
  try {
    const user = await resolveUserFromRequest(req);
    const result = await clearCartService(user.id);
    return NextResponse.json(result);
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
