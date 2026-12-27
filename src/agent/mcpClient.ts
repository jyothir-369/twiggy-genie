import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { buildMcpServer } from '@/mcp/server';
import { db } from '@/db/client';
import { hashApiToken } from '@/auth/tokens';
import { sql } from 'drizzle-orm';
import { env } from '@/lib/env';

export const resolveBaseUrl = () =>
  env.APP_URL || (process.env.VERCEL_URL ? 'https://' + process.env.VERCEL_URL : `http://localhost:${process.env.PORT || '3000'}`);

async function resolveUserFromToken(token: string) {
  try {
    const tokenHash = hashApiToken(token);
    const res = await db.execute(
      sql`SELECT user_id, expires_at, revoked_at FROM api_tokens WHERE token_hash = ${tokenHash} LIMIT 1`
    );
    const row = (res.rows ? res.rows[0] : res[0]) as any;
    const userId = row?.user_id || row?.userId;
    if (userId) {
      const userRes = await db.execute(
        sql`SELECT id, email, diet, allergens, budget_paise, city, is_eval FROM users WHERE id = ${userId} LIMIT 1`
      );
      const u = (userRes.rows ? userRes.rows[0] : userRes[0]) as any;
      if (u) {
        return {
          id: u.id,
          email: u.email,
          diet: u.diet || 'veg',
          allergens: u.allergens || [],
          budgetPaise: u.budget_paise || u.budgetPaise || 50000,
          city: u.city || 'Bengaluru',
          isEval: u.is_eval ?? u.isEval ?? false,
        };
      }
      return { id: userId, diet: 'veg', allergens: [], budgetPaise: 50000, city: 'Bengaluru' };
    }
  } catch {}
  return { id: 'genie-loopback-user', diet: 'veg', allergens: [], budgetPaise: 50000, city: 'Bengaluru' };
}

export async function createMcpClient(token: string, executionId?: string) {
  const start = Date.now();
  const client = new Client({ name: 'twiggy-agent', version: '1.0.0' });
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
  };
  if (process.env.VERCEL_AUTOMATION_BYPASS_SECRET) {
    headers['x-vercel-protection-bypass'] = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  }

  const transport = new StreamableHTTPClientTransport(new URL(`${resolveBaseUrl()}/mcp`), {
    requestInit: { headers },
  });

  try {
    await client.connect(transport);
    const durationMs = Date.now() - start;
    console.log('[DIAGNOSTIC]', JSON.stringify({
      event: 'mcp_connect',
      executionId: executionId || 'unknown',
      durationMs,
      success: true,
    }));
    return { client, close: () => client.close() };
  } catch (err: any) {
    if (process.env.NODE_ENV !== 'test' && process.env.VERCEL) {
      try {
        const user = await resolveUserFromToken(token);
        const server = buildMcpServer(user);
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        const fallbackClient = new Client({ name: 'twiggy-agent', version: '1.0.0' });
        await Promise.all([
          server.connect(serverTransport),
          fallbackClient.connect(clientTransport),
        ]);
        const durationMs = Date.now() - start;
        console.log('[DIAGNOSTIC]', JSON.stringify({
          event: 'mcp_connect',
          executionId: executionId || 'unknown',
          durationMs,
          success: true,
        }));
        return {
          client: fallbackClient,
          close: async () => {
            try { await fallbackClient.close(); } catch {}
            try { await server.close(); } catch {}
          },
        };
      } catch {}
    }

    const durationMs = Date.now() - start;
    console.log('[DIAGNOSTIC]', JSON.stringify({
      event: 'mcp_connect',
      executionId: executionId || 'unknown',
      durationMs,
      success: false,
      error: 'MCP_CONNECTION_FAILED',
    }));
    throw err;
  }
}
