import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { buildMcpServer } from '@/mcp/server';
import { db } from '@/db/client';
import { hashApiToken } from '@/auth/tokens';
import { checkRateLimit, hasEvalBypass } from '@/lib/rateLimit';
import { sql } from 'drizzle-orm';

export const maxDuration = 60;
export const runtime = 'nodejs';

async function resolveUserFromBearer(header: string | null) {
  if (!header || !header.startsWith('Bearer ')) return null;
  const rawToken = header.substring(7).trim();
  const tokenHash = hashApiToken(rawToken);

  const res = await db.execute(sql`SELECT id, user_id, token_hash, expires_at, revoked_at FROM api_tokens WHERE token_hash = ${tokenHash}`);
  const tokenRecord = (res.rows ? res.rows[0] : res[0]) as any;
  console.log('resolveUserFromBearer tokenHash:', tokenHash, 'found record:', !!tokenRecord);
  if (!tokenRecord) return null;

  const revokedAt = tokenRecord.revoked_at || tokenRecord.revokedAt;
  const expiresAt = tokenRecord.expires_at || tokenRecord.expiresAt;
  const userId = tokenRecord.user_id || tokenRecord.userId;
  const id = tokenRecord.id;

  if (revokedAt || new Date(expiresAt) <= new Date()) return null;

  await db.execute(sql`UPDATE api_tokens SET last_used_at = ${new Date()} WHERE id = ${id}`);
  const userRes = await db.execute(sql`SELECT id, email, diet, allergens, budget_paise, city, is_eval FROM users WHERE id = ${userId}`);
  const user = (userRes.rows ? userRes.rows[0] : userRes[0]) as any;
  if (!user) return null;

  return {
    id: user.id,
    email: user.email,
    diet: user.diet,
    allergens: user.allergens || [],
    budgetPaise: user.budget_paise || user.budgetPaise || 50000,
    city: user.city,
    isEval: user.is_eval ?? user.isEval ?? false,
  };
}

async function handle(req: Request) {
  const authHeader = req.headers.get('authorization');
  const user = await resolveUserFromBearer(authHeader);
  if (!user) {
    return new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'Unauthorized MCP request. Provide valid Bearer token.' } }), {
      status: 401,
      headers: { 'www-authenticate': 'Bearer realm="twiggy-mcp"', 'content-type': 'application/json' },
    });
  }

  if (!hasEvalBypass(req)) {
    try {
      checkRateLimit(`mcp:${user.id}`, 600, 60000);
    } catch {
      return new Response(JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Rate limit exceeded (600/min).' } }), {
        status: 429,
        headers: { 'content-type': 'application/json' },
      });
    }
  }

  const server = buildMcpServer(user);
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  return transport.handleRequest(req);
}

export { handle as POST, handle as GET, handle as DELETE };
