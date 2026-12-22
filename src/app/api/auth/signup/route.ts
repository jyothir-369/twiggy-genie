import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { users, apiTokens, addresses, cityAnchors } from '@/db/schema';
import { hashPassword } from '@/auth/password';
import { createSessionJwt } from '@/auth/session';
import { generateApiToken } from '@/auth/tokens';
import { eq } from 'drizzle-orm';
import { toPaise } from '@/lib/money';
import crypto from 'crypto';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { email, password, name, city, diet, allergens, budget } = body;

    if (!email || !password || !city) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Email, password, and city are required.' } }, { status: 400 });
    }

    const [existing] = await db.select().from(users).where(eq(users.email, email));
    if (existing) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Email already registered.' } }, { status: 400 });
    }

    const passwordHash = await hashPassword(password);
    const budgetPaise = budget ? toPaise(Number(budget)) : 50000;
    const userId = crypto.randomUUID();

    const [user] = await db
      .insert(users)
      .values({
        id: userId,
        email,
        passwordHash,
        name: name || 'User',
        city,
        diet: diet || 'veg',
        allergens: allergens || [],
        budgetPaise,
        isEval: false,
      })
      .returning();

    // Look up chosen city in city_anchors, falling back to Bangalore if not found
    const [anchor] = await db.select().from(cityAnchors).where(eq(cityAnchors.city, city));
    const defaultLat = anchor ? anchor.lat : 12.9716;
    const defaultLng = anchor ? anchor.lng : 77.5946;

    // Create default address
    await db.insert(addresses).values({
      id: crypto.randomUUID(),
      userId: user.id,
      label: 'Home',
      line1: 'Main Street',
      city,
      lat: defaultLat,
      lng: defaultLng,
      isDefault: true,
    });

    const sessionJwt = await createSessionJwt(user.id);
    const { rawToken, tokenHash } = generateApiToken();
    await db.insert(apiTokens).values({
      id: crypto.randomUUID(),
      userId: user.id,
      tokenHash,
      kind: 'mcp',
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
    });

    const res = NextResponse.json({ success: true, user: { id: user.id, email: user.email, name: user.name }, token: rawToken });
    res.cookies.set('twiggy_session', sessionJwt, { httpOnly: true, secure: process.env.NODE_ENV === 'production', path: '/' });
    return res;
  } catch (err: any) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: err.message } }, { status: 400 });
  }
}
