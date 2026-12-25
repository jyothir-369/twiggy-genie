import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { users, apiTokens, addresses, carts, cityAnchors } from '@/db/schema';
import { generateApiToken } from '@/auth/tokens';
import { toPaise } from '@/lib/money';
import { hasEvalBypass, checkRateLimit } from '@/lib/rateLimit';
import { DomainError } from '@/lib/errors';
import { z } from 'zod';
import { eq, sql } from 'drizzle-orm';
import crypto from 'crypto';
import { SUPPORTED_CITIES } from '@/domain/geo';

const CITY_ALIASES: Record<string, string> = {
  'bangalore': 'Bengaluru',
  'bengaluru': 'Bengaluru',
  'mumbai': 'Mumbai',
  'bombay': 'Mumbai',
  'delhi': 'Delhi',
  'new delhi': 'Delhi',
  'gurgaon': 'Gurugram',
  'gurugram': 'Gurugram',
  'hyderabad': 'Hyderabad',
  'chennai': 'Chennai',
  'pune': 'Pune',
};

const BodySchema = z.object({
  diet: z.enum(['veg', 'jain', 'eggetarian', 'nonveg']),
  allergens: z.array(z.string().min(1).max(40)).max(20).default([]),
  city: z.string().min(2).max(60),
  budget: z.number().positive().max(100000),
});

export async function POST(req: Request) {
  try {
    if (!hasEvalBypass(req)) {
      const clientIp = req.headers.get('x-forwarded-for') || '127.0.0.1';
      checkRateLimit(`eval_token_${clientIp}`, 600, 60000);
    }

    const json = await req.json().catch(() => ({}));
    const body = BodySchema.parse(json);

    const normalizedCityKey = body.city.trim().toLowerCase();
    const resolvedCityName = CITY_ALIASES[normalizedCityKey];
    if (!resolvedCityName || !SUPPORTED_CITIES.includes(resolvedCityName as typeof SUPPORTED_CITIES[number])) {
      return NextResponse.json(
        { error: { code: 'VALIDATION', message: `Unsupported city "${body.city}". Supported cities: ${SUPPORTED_CITIES.join(', ')}` } },
        { status: 400 }
      );
    }

    // Prefer the precomputed anchor. If the test database adapter does not
    // expose its columns correctly, derive a city-local centroid from restaurants.
    const anchorResult = await db.execute(sql`
      SELECT lat, lng
      FROM city_anchors
      WHERE city = ${resolvedCityName}
      LIMIT 1
    `);

    const anchorRows = anchorResult.rows || anchorResult;
    const anchorRow = anchorRows[0] as any;

    let anchorLat = Number(anchorRow?.lat ?? anchorRow?.LAT);
    let anchorLng = Number(anchorRow?.lng ?? anchorRow?.LNG);

    const validCoordinates = (lat: number, lng: number) =>
      Number.isFinite(lat) &&
      Number.isFinite(lng) &&
      lat >= -90 && lat <= 90 &&
      lng >= -180 && lng <= 180;

    if (!validCoordinates(anchorLat, anchorLng)) {
      const restaurantResult = await db.execute(sql`
        SELECT lat, lng
        FROM restaurants
        WHERE city = ${resolvedCityName}
          AND accepting_orders = true
      `);

      const restaurantRows = restaurantResult.rows || restaurantResult;
      const points = (restaurantRows as any[])
        .map((row: any) => ({
          lat: Number(row.lat ?? row.LAT),
          lng: Number(row.lng ?? row.LNG),
        }))
        .filter((point: any) => validCoordinates(point.lat, point.lng));

      if (points.length === 0) {
        throw new DomainError(
          'INTERNAL_ERROR',
          `No valid restaurant coordinates exist for evaluation city ${resolvedCityName}.`
        );
      }

      anchorLat = points.reduce((sum: number, point: any) => sum + point.lat, 0) / points.length;
      anchorLng = points.reduce((sum: number, point: any) => sum + point.lng, 0) / points.length;
    }

    if (!validCoordinates(anchorLat, anchorLng)) {
      throw new DomainError(
        'INTERNAL_ERROR',
        `Could not resolve valid coordinates for evaluation city ${resolvedCityName}.`
      );
    }

    const userId = crypto.randomUUID();

    const { token } = await db.transaction(async (tx: any) => {
      await tx.insert(users).values({
        id: userId,
        email: null,
        passwordHash: null,
        name: 'Eval User',
        diet: body.diet,
        allergens: body.allergens || [],
        budgetPaise: toPaise(body.budget),
        city: resolvedCityName,
        isEval: true,
      });

      await tx.insert(addresses).values({
        id: crypto.randomUUID(),
        userId,
        label: 'Home',
        line1: 'Eval Address',
        city: resolvedCityName,
        lat: anchorLat,
        lng: anchorLng,
        isDefault: true,
      });

      await tx.insert(carts).values({
        id: crypto.randomUUID(),
        userId,
      });

      const { rawToken, tokenHash } = generateApiToken();
      const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

      await tx.insert(apiTokens).values({
        id: crypto.randomUUID(),
        userId,
        tokenHash,
        kind: 'eval',
        expiresAt,
      });

      return { token: rawToken };
    });

    return NextResponse.json({ token });
  } catch (err: any) {
    const code = err instanceof DomainError ? err.code : 'VALIDATION';
    const message = err instanceof DomainError ? err.message : 'Internal error';
    return NextResponse.json({ error: { code, message } }, { status: 400 });
  }
}
