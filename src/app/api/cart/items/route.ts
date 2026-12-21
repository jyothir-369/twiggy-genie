import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { addToCartService } from '@/domain/cart';

export async function POST(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const body = await req.json();
    const { dishId, quantity, mode, replace_cart } = body;

    if (!dishId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'dishId is required.' } }, { status: 400 });
    }

    const updatedCart = await addToCartService(user.id, dishId, quantity !== undefined ? quantity : 1, mode || 'add', replace_cart || false);
    return NextResponse.json(updatedCart);
  } catch (err: any) {
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : code === 'DIET_VIOLATION' || code === 'ALLERGEN_VIOLATION' || code === 'CART_RESTAURANT_CONFLICT' || code === 'RESTAURANT_CLOSED' || code === 'OUT_OF_DELIVERY_RANGE' ? 400 : 400;
    return NextResponse.json({ error: { code, message: err.message, hint: err.hint } }, { status });
  }
}
