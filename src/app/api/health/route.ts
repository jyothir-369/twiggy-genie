import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import { SUPPORTED_CITIES } from '@/domain/geo';

const REQUIRED_CITIES: readonly string[] = SUPPORTED_CITIES;

export async function GET() {
  try {
    const restRes = await db.execute(sql`SELECT count(*) as count FROM restaurants`);
    const dishRes = await db.execute(sql`SELECT count(*) as count FROM dishes`);
    const restaurantCount = Number(restRes.rows?.[0]?.count ?? restRes[0]?.count ?? 0);
    const dishCount = Number(dishRes.rows?.[0]?.count ?? dishRes[0]?.count ?? 0);

    if (restaurantCount < 120 || dishCount < 3000) {
      return NextResponse.json({
        status: 'error',
        database: 'not_fully_seeded',
        restaurantCount,
        dishCount,
        message: 'Database is insufficiently seeded (requires >= 120 restaurants and >= 3000 dishes).',
        timestamp: new Date().toISOString(),
      }, { status: 503 });
    }

    const anchorsRes = await db.execute(sql`SELECT city, coverage_pct FROM city_anchors`);
    const anchors = anchorsRes.rows || anchorsRes;

    for (const city of REQUIRED_CITIES) {
      const found = anchors.find((a: any) => a.city === city);
      if (!found || Number(found.coverage_pct) < 95) {
        return NextResponse.json({
          status: 'error',
          database: 'incomplete_city_anchors',
          missingOrLowCoverageCity: city,
          anchors,
          message: `Required city anchor for ${city} is missing or has coverage below 95%.`,
          timestamp: new Date().toISOString(),
        }, { status: 503 });
      }
    }

    return NextResponse.json({
      status: 'ok',
      database: 'connected',
      restaurantCount,
      dishCount,
      cityAnchorsCount: anchors.length,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json({
      status: 'error',
      database: 'unreachable',
      message: err.message,
      timestamp: new Date().toISOString(),
    }, { status: 503 });
  }
}
