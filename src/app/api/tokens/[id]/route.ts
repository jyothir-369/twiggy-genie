import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { db } from '@/db/client';
import { apiTokens } from '@/db/schema';
import { eq, and } from 'drizzle-orm';

export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const user = await resolveUserFromRequest(req);
    const { id } = await params;

    await db
      .update(apiTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(apiTokens.id, id), eq(apiTokens.userId, user.id)));

    return NextResponse.json({ success: true });
  } catch (err: any) {
    const status = err.code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code: err.code || 'VALIDATION', message: err.message } }, { status });
  }
}
