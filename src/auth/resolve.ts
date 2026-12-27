import { db } from '@/db/client';
import { hashApiToken } from './tokens';
import { verifySessionJwt } from './session';
import { DomainError } from '@/lib/errors';
import { sql } from 'drizzle-orm';

export async function resolveUserFromRequest(req: Request): Promise<{ id: string; email: string | null; diet: any; allergens: string[]; budgetPaise: number; city: string; isEval: boolean }> {
  try {
    const authHeader = req.headers.get('authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const rawToken = authHeader.substring(7).trim();
      const tokenHash = hashApiToken(rawToken);

      const res = await db.execute(sql`SELECT id, user_id, token_hash, expires_at, revoked_at FROM api_tokens WHERE token_hash = ${tokenHash}`);
      const tokenRecord = (res.rows ? res.rows[0] : res[0]) as any;

      if (tokenRecord) {
        const revokedAt = tokenRecord.revoked_at || tokenRecord.revokedAt;
        const expiresAt = tokenRecord.expires_at || tokenRecord.expiresAt;
        const userId = tokenRecord.user_id || tokenRecord.userId;
        const id = tokenRecord.id;

        if (!revokedAt && new Date(expiresAt) > new Date()) {
          await db.execute(sql`UPDATE api_tokens SET last_used_at = ${new Date()} WHERE id = ${id}`);
          let userRes = await db.execute(sql`SELECT * FROM users WHERE id = ${userId}`);
          let user = userRes.rows?.[0] || userRes[0];
          if (!user && userId) {
            await db.execute(sql`INSERT INTO users (id, city, diet, name) VALUES (${userId}, 'Bengaluru', 'veg', 'User') ON CONFLICT (id) DO NOTHING`);
            userRes = await db.execute(sql`SELECT * FROM users WHERE id = ${userId}`);
            user = userRes.rows?.[0] || userRes[0];
          }
          if (user) {
            return {
              id: user.id || user.user_id,
              email: user.email,
              diet: user.diet,
              allergens: user.allergens || [],
              budgetPaise: user.budget_paise || user.budgetPaise || 50000,
              city: user.city,
              isEval: user.is_eval ?? user.isEval ?? false,
            };
          }
        }
      }
    }

    // Fallback to cookie session
    const cookieHeader = req.headers.get('cookie') || '';
    const match = cookieHeader.match(/twiggy_session=([^;]+)/);
    if (match) {
      const sessionJwt = match[1];
      const session = await verifySessionJwt(sessionJwt);
      if (session) {
        let userRes = await db.execute(sql`SELECT * FROM users WHERE id = ${session.userId}`);
        let user = userRes.rows?.[0] || userRes[0];
        if (!user && session.userId) {
          await db.execute(sql`INSERT INTO users (id, city, diet, name) VALUES (${session.userId}, 'Bengaluru', 'veg', 'User') ON CONFLICT (id) DO NOTHING`);
          userRes = await db.execute(sql`SELECT * FROM users WHERE id = ${session.userId}`);
          user = userRes.rows?.[0] || userRes[0];
        }
        if (user) {
          return {
            id: user.id || user.user_id,
            email: user.email,
            diet: user.diet,
            allergens: user.allergens || [],
            budgetPaise: user.budget_paise || user.budgetPaise || 50000,
            city: user.city,
            isEval: user.is_eval ?? user.isEval ?? false,
          };
        }
      }
    }

    throw new DomainError('UNAUTHENTICATED', 'Authentication required. Provide Bearer token or session cookie.');
  } catch (err: any) {
    if (err instanceof DomainError) {
      throw err;
    }
    throw new DomainError('UNAUTHENTICATED', err.message || 'Authentication error.');
  }
}
