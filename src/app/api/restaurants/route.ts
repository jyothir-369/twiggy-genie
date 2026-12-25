import { NextResponse } from 'next/server';
import { searchRestaurantsService } from '@/domain/catalog';
import { resolveUserFromRequest } from '@/auth/resolve';
import { resolveCity } from '@/domain/geo';

export async function GET(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const url = new URL(req.url);
    const city = resolveCity(url.searchParams.get('city') || user.city);
    const cuisine = url.searchParams.get('cuisine') || undefined;
    const minRating = url.searchParams.get('min_rating') ? Number(url.searchParams.get('min_rating')) : undefined;
    const openNow = url.searchParams.get('openNow') === 'true' || url.searchParams.get('open_now') === 'true';
    const q = url.searchParams.get('q') || url.searchParams.get('query') || undefined;
    const vegOnly = url.searchParams.get('veg') === 'true';
    const diet = url.searchParams.get('diet') || (vegOnly ? 'veg' : undefined);
    const maxPrice = url.searchParams.get('max_price') || url.searchParams.get('maxPrice') ? Number(url.searchParams.get('max_price') || url.searchParams.get('maxPrice')) : undefined;
    const maxEta = url.searchParams.get('max_eta') || url.searchParams.get('maxEta') ? Number(url.searchParams.get('max_eta') || url.searchParams.get('maxEta')) : undefined;
    const maxSpice = url.searchParams.get('max_spice') || url.searchParams.get('maxSpice') ? (Number(url.searchParams.get('max_spice') || url.searchParams.get('maxSpice')) as any) : undefined;
    const limit = url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : 25;

    const results = await searchRestaurantsService({
      city,
      cuisine,
      minRating,
      openNow,
      userId: user.id,
      query: q,
      maxEta,
      extraConstraints: {
        diet: diet as any,
        budget_max_inr: maxPrice,
        max_spice: maxSpice,
      },
    });

    return NextResponse.json({ restaurants: results.slice(0, limit), total: results.length });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
