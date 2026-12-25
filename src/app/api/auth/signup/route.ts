import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { users, apiTokens, carts } from '@/db/schema';
import { hashPassword } from '@/auth/password';
import { createSessionJwt } from '@/auth/session';
import { generateApiToken } from '@/auth/tokens';
import { eq } from 'drizzle-orm';
import { toPaise } from '@/lib/money';
import { checkRateLimit } from '@/lib/rateLimit';
import { resolveCity } from '@/domain/geo';
import { z } from 'zod';
import crypto from 'crypto';

const SignupSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(6),
  name: z.string().min(1).default('User'),
  city: z.string().min(2),
  diet: z.enum(['jain', 'veg', 'eggetarian', 'nonveg']).default('veg'),
  allergens: z.array(z.string()).default([]),
  budget: z.number().positive().optional(),
});

export async function POST(req: Request) {
  try {
    const clientIp = req.headers.get('x-forwarded-for') || '127.0.0.1';
    checkRateLimit(`signup_${clientIp}`, 20, 60000);

    const json = await req.json().catch(() => ({}));
    const body = SignupSchema.parse(json);
    const email = body.email;
    const city = resolveCity(body.city);

    const [existing] = await db.select().from(users).where(eq(users.email, email));
    if (existing) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Email already registered.' } }, { status: 400 });
    }

    const passwordHash = await hashPassword(body.password);
    const budgetPaise = body.budget ? toPaise(body.budget) : 50000;
    const userId = crypto.randomUUID();

    const { rawToken, tokenHash } = generateApiToken();
    const sessionJwt = await createSessionJwt(userId);

    await db.transaction(async (tx: any) => {
      await tx.insert(users).values({
        id: userId,
        email,
        passwordHash,
        name: body.name,
        city,
        diet: body.diet,
        allergens: body.allergens,
        budgetPaise,
        isEval: false,
      });

      await tx.insert(carts).values({
        id: crypto.randomUUID(),
        userId,
      });

      await tx.insert(apiTokens).values({
        id: crypto.randomUUID(),
        userId,
        tokenHash,
        kind: 'mcp',
        expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
      });
    });

    const res = NextResponse.json({ success: true, user: { id: userId, email, name: body.name }, token: rawToken });
    res.cookies.set('twiggy_session', sessionJwt, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    });
    return res;
  } catch (err: any) {
    const status = err.code === 'RATE_LIMITED' ? 429 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
