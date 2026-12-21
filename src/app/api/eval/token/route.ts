import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { users, apiTokens, addresses, carts, cityAnchors } from '@/db/schema';
import { generateApiToken } from '@/auth/tokens';
import { toPaise } from '@/lib/money';
import { hasEvalBypass, checkRateLimit } from '@/lib/rateLimit';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import crypto from 'crypto';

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
    if (!resolvedCityName) {
      const validCities = Object.values(CITY_ALIASES).filter((v, i, a) => a.indexOf(v) === i);
      return NextResponse.json(
        { error: { code: 'VALIDATION', message: `Unknown city "${body.city}". Valid cities: ${validCities.join(', ')}` } },
        { status: 400 }
      );
    }

    const [anchor] = await db.select().from(cityAnchors).where(eq(cityAnchors.city, resolvedCityName));
    const anchorLat = typeof anchor?.lat === 'number' ? anchor.lat : 12.9716;
    const anchorLng = typeof anchor?.lng === 'number' ? anchor.lng : 77.5946;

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
    console.error('evalToken error:', err);
    return NextResponse.json({ error: { code: 'VALIDATION', message: err.message, stack: err.stack } }, { status: 400 });
  }
}
