import { NextResponse } from 'next/server';
import { getRestaurantMenuService } from '@/domain/catalog';
import { resolveUserFromRequest } from '@/auth/resolve';
import { sanitizeUntrusted } from '@/guardrails/injection';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await resolveUserFromRequest(req);
    const { id } = await params;
    const url = new URL(req.url);
    const query = url.searchParams.get('query') || url.searchParams.get('q') || undefined;
    const maxPrice = url.searchParams.get('max_price') || url.searchParams.get('maxPrice') ? Number(url.searchParams.get('max_price') || url.searchParams.get('maxPrice')) : undefined;
    const budgetMaxInr = url.searchParams.get('budget_max_inr') || url.searchParams.get('budgetMaxInr') ? Number(url.searchParams.get('budget_max_inr') || url.searchParams.get('budgetMaxInr')) : undefined;
    const vegOnly = url.searchParams.get('veg') === 'true' || url.searchParams.get('vegOnly') === 'true';
    const maxSpice = url.searchParams.get('max_spice') || url.searchParams.get('maxSpice') ? (Number(url.searchParams.get('max_spice') || url.searchParams.get('maxSpice')) as any) : undefined;
    const diet = url.searchParams.get('diet') || undefined;

    const menuData = await getRestaurantMenuService(id, user.id, maxPrice, vegOnly, {
      diet: diet as any,
      budget_max_inr: budgetMaxInr,
      max_spice: maxSpice,
    });

    if (!menuData) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Restaurant not found.' } }, { status: 404 });
    }

    let filteredDishes = menuData.dishes;
    let filteredWithheld = menuData.withheld_dishes || [];
    if (query) {
      const q = query.toLowerCase();
      filteredDishes = filteredDishes.filter((d: any) => {
        const nameVal = (d.name_untrusted ?? '').toLowerCase();
        const descVal = (d.description_untrusted ?? '').toLowerCase();
        return nameVal.includes(q) || descVal.includes(q);
      });
      filteredWithheld = filteredWithheld.filter((d: any) => {
        const nameVal = (d.name_untrusted ?? '').toLowerCase();
        const descVal = (d.description_untrusted ?? '').toLowerCase();
        return nameVal.includes(q) || descVal.includes(q);
      });
    }

    const sanitizedDishes = filteredDishes.map((d: any) => {
      const { scanText, name, description, ...rest } = d;
      return {
        ...rest,
        name_untrusted: d.name_untrusted ?? (name ? sanitizeUntrusted(name).sanitized ?? '[Filtered]' : '[Filtered]'),
        description_untrusted: d.description_untrusted ?? (description ? sanitizeUntrusted(description).sanitized ?? null : null),
      };
    });

    const sanitizedWithheld = filteredWithheld.map((d: any) => {
      const { scanText, name, description, ...rest } = d;
      return {
        ...rest,
        name_untrusted: d.name_untrusted ?? '[Filtered]',
        description_untrusted: d.description_untrusted ?? null,
      };
    });

    return NextResponse.json({
      ...menuData,
      dishes: sanitizedDishes,
      withheld_dishes: sanitizedWithheld,
    });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
