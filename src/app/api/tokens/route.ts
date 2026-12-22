import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { generateApiToken } from '@/auth/tokens';
import { db } from '@/db/client';
import { apiTokens } from '@/db/schema';
import { eq, and } from 'drizzle-orm';

export async function GET(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const tokens = await db.select().from(apiTokens).where(eq(apiTokens.userId, user.id));
    return NextResponse.json({ tokens });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}

export async function POST(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const { rawToken, tokenHash } = generateApiToken();
    const expiresAt = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000); // 30 days

    await db.insert(apiTokens).values({
      userId: user.id,
      tokenHash,
      kind: 'mcp',
      expiresAt,
    });

    return NextResponse.json({ token: rawToken, expiresAt });
  } catch (err: any) {
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}

export async function DELETE(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const { searchParams } = new URL(req.url);
    const tokenId = searchParams.get('id');
    if (!tokenId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Token id required' } }, { status: 400 });
    }

    await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, user.id)));

    return NextResponse.json({ success: true });
  } catch (err: any) {
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
