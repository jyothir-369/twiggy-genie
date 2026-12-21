import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { users } from '@/db/schema';
import { verifyPassword } from '@/auth/password';
import { createSessionJwt } from '@/auth/session';
import { eq } from 'drizzle-orm';

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const { email, password } = body;

    if (!email || !password) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Email and password are required.' } }, { status: 400 });
    }

    const [user] = await db.select().from(users).where(eq(users.email, email));
    if (!user || !user.passwordHash) {
      return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid email or password.' } }, { status: 401 });
    }

    const isValid = await verifyPassword(user.passwordHash, password);
    if (!isValid) {
      return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Invalid email or password.' } }, { status: 401 });
    }

    const sessionJwt = await createSessionJwt(user.id);
    const res = NextResponse.json({ success: true, user: { id: user.id, email: user.email, name: user.name } });
    res.cookies.set('twiggy_session', sessionJwt, { httpOnly: true, secure: process.env.NODE_ENV === 'production', path: '/' });
    return res;
  } catch (err: any) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: err.message } }, { status: 400 });
  }
}
