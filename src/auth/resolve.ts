import { db } from '@/db/client';
import { users, apiTokens } from '@/db/schema';
import { eq, and, gt, isNull } from 'drizzle-orm';
import { hashApiToken } from './tokens';
import { verifySessionJwt } from './session';
import { DomainError } from '@/lib/errors';

export async function resolveUserFromRequest(req: Request): Promise<{ id: string; email: string | null; diet: any; allergens: string[]; budgetPaise: number; city: string; isEval: boolean }> {
  const authHeader = req.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const rawToken = authHeader.substring(7).trim();
    const tokenHash = hashApiToken(rawToken);

    const [tokenRecord] = await db
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt), gt(apiTokens.expiresAt, new Date())));

    if (tokenRecord) {
      await db.update(apiTokens).set({ lastUsedAt: new Date() }).where(eq(apiTokens.id, tokenRecord.id));
      const [user] = await db.select().from(users).where(eq(users.id, tokenRecord.userId));
      if (user) return user;
    }
  }

  // Fallback to cookie session
  const cookieHeader = req.headers.get('cookie') || '';
  const match = cookieHeader.match(/twiggy_session=([^;]+)/);
  if (match) {
    const sessionJwt = match[1];
    const session = await verifySessionJwt(sessionJwt);
    if (session) {
      const [user] = await db.select().from(users).where(eq(users.id, session.userId));
      if (user) return user;
    }
  }

  throw new DomainError('UNAUTHENTICATED', 'Authentication required. Provide Bearer token or session cookie.');
}
