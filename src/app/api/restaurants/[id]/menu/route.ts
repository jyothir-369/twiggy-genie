import { NextResponse } from 'next/server';
import { getRestaurantMenuService } from '@/domain/catalog';
import { resolveUserFromRequest } from '@/auth/resolve';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await resolveUserFromRequest(req);
    const { id } = await params;
    const url = new URL(req.url);
    const query = url.searchParams.get('query') || url.searchParams.get('q') || undefined;
    const maxPrice = url.searchParams.get('max_price') ? Number(url.searchParams.get('max_price')) : undefined;
    const maxSpice = url.searchParams.get('max_spice') ? (Number(url.searchParams.get('max_spice')) as any) : undefined;

    const menuData = await getRestaurantMenuService(id, user.id, {
      budget_max_inr: maxPrice,
      max_spice: maxSpice,
    });

    if (!menuData) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Restaurant not found.' } }, { status: 404 });
    }

    let filteredDishes = menuData.dishes;
    if (query) {
      const q = query.toLowerCase();
      filteredDishes = filteredDishes.filter((d: any) => d.name.toLowerCase().includes(q) || (d.description && d.description.toLowerCase().includes(q)));
    }

    const sanitizedDishes = filteredDishes.map((d: any) => {
      const { scanText, ...rest } = d;
      return rest;
    });

    return NextResponse.json({
      ...menuData,
      dishes: sanitizedDishes,
    });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
