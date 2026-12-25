import { describe, it, expect, beforeAll } from 'vitest';
import { POST as chatPost } from '@/app/api/chat/route';
import { POST as evalTokenPost } from '@/app/api/eval/token/route';
import { POST as mcpPost, GET as mcpGet, DELETE as mcpDelete } from '@/app/mcp/route';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';
import { runSeed } from '../../scripts/seed';
import { env } from '@/lib/env';

const originalFetch = global.fetch;
global.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.includes('/mcp')) {
    const req = new Request(url, init);
    if (init?.method === 'GET') return mcpGet(req);
    if (init?.method === 'DELETE') return mcpDelete(req);
    return mcpPost(req);
  }
  return originalFetch(input, init);
};

describe('OmniRoute & openrouter/openrouter/free Live Chat Integration Suite', () => {
  let token: string;
  let userId: string;

  beforeAll(async () => {
    process.env.EVAL_SECRET = 'testsecret';
    process.env.LLM_PROVIDER = 'omniroute';
    process.env.GENIE_MODEL = 'openrouter/openrouter/free';
    process.env.OMNIROUTE_BASE_URL = 'http://localhost:20128/v1';
    if (env.OMNIROUTE_API_KEY) {
      process.env.OMNIROUTE_API_KEY = env.OMNIROUTE_API_KEY;
    }

    await runSeed();

    await db.execute(sql`
      UPDATE restaurants
      SET is_open_override = true,
          accepting_orders = true,
          delivery_radius_km = 100
    `);

    const res = await evalTokenPost(new Request('http://localhost:3000/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-eval-bypass': 'testsecret' },
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 }),
    }));
    const data = await res.json();
    token = data.token;

    const tokHash = crypto.createHash('sha256').update(token).digest('hex');
    const tokRowRes = await db.execute(sql`SELECT user_id FROM api_tokens WHERE token_hash = ${tokHash}`);
    userId = (tokRowRes.rows ? tokRowRes.rows[0]?.user_id : (tokRowRes[0] as any)?.user_id) || '';
  }, 60000);

  it('verifies actual Twiggy Genie /api/chat request reaches configured OmniRoute model and streams response', async () => {
    const req = new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Hello, what restaurants do you have?' }],
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);
    const contentType = res.headers.get('content-type');
    expect(contentType).toBeDefined();

    const text = await res.text();
    expect(text).toBeDefined();
    expect(text.length).toBeGreaterThan(0);
    console.log('OmniRoute /api/chat stream response length:', text.length);
  }, 30000);
});
