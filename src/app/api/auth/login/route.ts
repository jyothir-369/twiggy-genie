import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { verifyPassword } from '@/auth/password';
import { createSessionJwt } from '@/auth/session';
import { sql } from 'drizzle-orm';
import { checkRateLimit } from '@/lib/rateLimit';
import { z } from 'zod';

const LoginSchema = z.object({
  email: z.string().trim().email().toLowerCase(),
  password: z.string().min(1),
});

export async function POST(req: Request) {
  try {
    const clientIp = req.headers.get('x-forwarded-for') || '127.0.0.1';
    const json = await req.json().catch(() => ({}));
    const body = LoginSchema.parse(json);
    const email = body.email;

    checkRateLimit(`login_${email}_${clientIp}`, 10, 60000);

    const userRes = await db.execute(sql`
      SELECT id, email, password_hash AS "passwordHash", name, city
      FROM users
      WHERE email = ${email}
    `);
    const user = (userRes.rows ? userRes.rows[0] : (userRes[0] as any)) as any;
    const passwordHash = user ? (user.passwordHash || user.password_hash) : undefined;

    if (!user || !passwordHash) {
      return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid email or password.' } }, { status: 401 });
    }

    const isValid = await verifyPassword(passwordHash, body.password);
    if (!isValid) {
      return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid email or password.' } }, { status: 401 });
    }

    const sessionJwt = await createSessionJwt(user.id);
    const res = NextResponse.json({ success: true, user: { id: user.id, email: user.email, name: user.name } });
    res.cookies.set('twiggy_session', sessionJwt, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'lax',
      path: '/',
      maxAge: 7 * 24 * 60 * 60,
    });
    return res;
  } catch (err: any) {
    const status = err.code === 'RATE_LIMITED' ? 429 : err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
