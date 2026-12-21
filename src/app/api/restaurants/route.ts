import { NextResponse } from 'next/server';
import { searchRestaurantsService } from '@/domain/catalog';
import { resolveUserFromRequest } from '@/auth/resolve';

export async function GET(req: Request) {
  try {
    const user = await resolveUserFromRequest(req); // Requires authentication
    const url = new URL(req.url);
    const city = url.searchParams.get('city') || user.city;
    const cuisine = url.searchParams.get('cuisine') || undefined;
    const minRating = url.searchParams.get('min_rating') ? Number(url.searchParams.get('min_rating')) : undefined;
    const openNow = url.searchParams.get('openNow') === 'true';

    const results = await searchRestaurantsService({
      city,
      cuisine,
      minRating,
      openNow,
      userId: user.id,
    });

    return NextResponse.json({ restaurants: results });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
