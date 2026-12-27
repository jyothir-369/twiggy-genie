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
    const openNowParam = url.searchParams.get('openNow') ?? url.searchParams.get('open_now');
    const openNow = openNowParam !== 'false';
    const q = url.searchParams.get('q') || url.searchParams.get('query') || undefined;
    const vegOnly = url.searchParams.get('veg') === 'true' || url.searchParams.get('vegOnly') === 'true';
    const diet = url.searchParams.get('diet') || undefined;
    const maxPrice = url.searchParams.get('max_price') || url.searchParams.get('maxPrice') ? Number(url.searchParams.get('max_price') || url.searchParams.get('maxPrice')) : undefined;
    const budgetMaxInr = url.searchParams.get('budget_max_inr') || url.searchParams.get('budgetMaxInr') ? Number(url.searchParams.get('budget_max_inr') || url.searchParams.get('budgetMaxInr')) : undefined;
    const maxEta = url.searchParams.get('max_eta') || url.searchParams.get('maxEta') ? Number(url.searchParams.get('max_eta') || url.searchParams.get('maxEta')) : undefined;
    const maxSpice = url.searchParams.get('max_spice') || url.searchParams.get('maxSpice') ? (Number(url.searchParams.get('max_spice') || url.searchParams.get('maxSpice')) as any) : undefined;
    const sortByParam = url.searchParams.get('sort_by') || url.searchParams.get('sortBy') || url.searchParams.get('sort') || 'relevance';
    const sortBy = ['relevance', 'eta', 'rating', 'price'].includes(sortByParam) ? sortByParam as any : 'relevance';

    const rawLimit = url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : 25;
    const limit = Math.min(Math.max(isNaN(rawLimit) ? 25 : rawLimit, 1), 25);

    const rawOffset = url.searchParams.get('offset') ? Number(url.searchParams.get('offset')) : 0;
    const offset = Math.max(isNaN(rawOffset) ? 0 : rawOffset, 0);

    const results = await searchRestaurantsService({
      city,
      cuisine,
      minRating,
      openNow,
      userId: user.id,
      query: q,
      maxEta,
      vegOnly,
      maxDishPriceInr: maxPrice,
      sortBy,
      extraConstraints: {
        diet: diet as any,
        budget_max_inr: budgetMaxInr,
        max_spice: maxSpice,
      },
    });

    const paginated = results.slice(offset, offset + limit);
    const hasMore = offset + paginated.length < results.length;

    return NextResponse.json({
      restaurants: paginated,
      total: results.length,
      limit,
      offset,
      has_more: hasMore,
    });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
