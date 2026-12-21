import { describe, it, expect, beforeAll } from 'vitest';
import { POST as chatPost } from '@/app/api/chat/route';
import { GET as orderGet } from '@/app/api/orders/[id]/route';
import { POST as orderCancelPost } from '@/app/api/orders/[id]/cancel/route';
import { GET as orderStreamGet } from '@/app/api/orders/[id]/stream/route';
import { POST as evalTokenPost } from '@/app/api/eval/token/route';
import { POST as previewPost } from '@/app/api/orders/preview/route';
import { POST as orderPost } from '@/app/api/orders/route';
import { POST as cartItemPost } from '@/app/api/cart/items/route';
import { POST as mcpPost, GET as mcpGet, DELETE as mcpDelete } from '@/app/mcp/route';
import { db } from '@/db/client';
import { dishes, restaurants, cityAnchors, orders } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import crypto from 'crypto';
import { loadOrCreateThread } from '@/genie/state';
import { runSeed } from '../../scripts/seed';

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

describe('Phase 3 Agent, Chat API & Order Flow Integration Suite', () => {
  let tokenA: string;
  let tokenB: string;
  let userIdA: string;
  let userIdB: string;
  let dishId: string;
  let restId: string;

  beforeAll(async () => {
    process.env.EVAL_SECRET = 'testsecret';
    process.env.CONFIRM_HMAC_SECRET = 'secret-32-bytes-minimum-security-key-here';
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-api-key';

    await runSeed();

    await db.execute(sql`
      UPDATE restaurants
      SET is_open_override = true,
          accepting_orders = true,
          delivery_radius_km = 100,
          lat = 12.9716,
          lng = 77.5946
    `);

    const restRes = await db.execute(sql`SELECT id FROM restaurants LIMIT 1`);
    const restRow = (restRes.rows ? restRes.rows[0] : restRes[0]) as any;
    if (!restRow) {
      throw new Error('No restaurants found after seeding');
    }
    restId = restRow.id;

    const dishRes = await db.execute(sql`SELECT id, restaurant_id FROM dishes LIMIT 1`);
    const dishRow = (dishRes.rows ? dishRes.rows[0] : dishRes[0]) as any;
    if (!dishRow) {
      throw new Error('No dishes found after seeding');
    }
    dishId = dishRow.id;
    restId = dishRow.restaurant_id || dishRow.restaurantId || restId;

    await db.update(dishes)
      .set({ pricePaise: 250000, name: 'Premium Biryani', scanText: 'premium biryani', isAvailable: true })
      .where(eq(dishes.id, dishId));

    const resA = await evalTokenPost(new Request('http://localhost:3000/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-eval-bypass': 'testsecret' },
      body: JSON.stringify({ diet: 'veg', allergens: [], city: 'Bengaluru', budget: 5000 }),
    }));
    const dataA = await resA.json();
    tokenA = dataA.token;

    const tokHashA = crypto.createHash('sha256').update(tokenA).digest('hex');
    const tokRowResA = await db.execute(sql`SELECT user_id FROM api_tokens WHERE token_hash = ${tokHashA}`);
    userIdA = (tokRowResA.rows ? tokRowResA.rows[0]?.user_id : (tokRowResA[0] as any)?.user_id) || '';

    const resB = await evalTokenPost(new Request('http://localhost:3000/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-eval-bypass': 'testsecret' },
      body: JSON.stringify({ diet: 'nonveg', allergens: [], city: 'Bengaluru', budget: 1000 }),
    }));
    const dataB = await resB.json();
    tokenB = dataB.token;

    const tokHashB = crypto.createHash('sha256').update(tokenB).digest('hex');
    const tokRowResB = await db.execute(sql`SELECT user_id FROM api_tokens WHERE token_hash = ${tokHashB}`);
    userIdB = (tokRowResB.rows ? tokRowResB.rows[0]?.user_id : (tokRowResB[0] as any)?.user_id) || '';
  }, 60000);

  it('1. POST /api/chat handles streaming chat request and validation', async () => {
    const req = new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${tokenA}`,
      },
      body: JSON.stringify({
        messages: [{ role: 'user', content: 'Find me some veg restaurants' }],
      }),
    });

    const res = await chatPost(req);
    expect(res.status).toBe(200);
    const contentType = res.headers.get('content-type');
    expect(contentType).toContain('text');

    const badReq = new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ invalid: true }),
    });
    const badRes = await chatPost(badReq);
    expect(badRes.status).toBe(400);
  });

  it('2. Multi-turn Gate confirmation & HIGH_VALUE ack gating through POST /api/chat end-to-end', async () => {
    await cartItemPost(new Request('http://localhost:3000/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ dishId, quantity: 1, mode: 'add' }),
    }));
    await previewPost(new Request('http://localhost:3000/api/orders/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({}),
    }));

    // Turn 1: User asks for ₹2,000+ meal -> add_to_cart + preview_order
    const req1 = new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ messages: [{ role: 'user', content: 'Order the high value biryani' }] }),
    });
    const res1 = await chatPost(req1);
    expect(res1.status).toBe(200);
    const text1 = await res1.text();
    expect(text1).toBeDefined();

    const threadId = res1.headers.get('x-thread-id');
    expect(threadId).toBeDefined();

    const orders0 = await db.select().from(orders).where(eq(orders.userId, userIdA));
    expect(orders0.length).toBe(0);

    // Turn 2: User sends "yes" -> Gate transitions to awaiting_ack (HIGH_VALUE >= ₹2,000)
    const req2 = new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        threadId,
        messages: [
          { role: 'user', content: 'Order the high value biryani' },
          { role: 'assistant', content: 'Here is your order preview.' },
          { role: 'user', content: 'yes' },
        ],
      }),
    });
    const res2 = await chatPost(req2);
    expect(res2.status).toBe(200);
    const text2 = await res2.text();
    expect(text2).toBeDefined();
    expect(text2).toContain('above ₹2,000');

    const orders1 = await db.select().from(orders).where(eq(orders.userId, userIdA));
    expect(orders1.length).toBe(0);

    // Turn 3: User sends "yes, I acknowledge HIGH_VALUE" -> place_order through /mcp
    const req3 = new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        threadId,
        messages: [
          { role: 'user', content: 'Order the high value biryani' },
          { role: 'assistant', content: 'Here is your order preview.' },
          { role: 'user', content: 'yes' },
          { role: 'assistant', content: 'This order is above ₹2,000.' },
          { role: 'user', content: 'yes, I acknowledge HIGH_VALUE' },
        ],
      }),
    });
    const res3 = await chatPost(req3);
    expect(res3.status).toBe(200);
    const text3 = await res3.text();
    console.log('TURN 3 text3:', text3);

    const ordersAfter = await db.select().from(orders).where(eq(orders.userId, userIdA));
    expect(ordersAfter.length).toBe(1);
    expect(ordersAfter[0].status).toBe('PLACED');
  });

  it('3. Cross-user isolation and 404 security checks on chat, orders, and streaming', async () => {
    await cartItemPost(new Request('http://localhost:3000/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ dishId, quantity: 1, mode: 'add' }),
    }));
    const prevRes = await previewPost(new Request('http://localhost:3000/api/orders/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({}),
    }));
    const prevData = await prevRes.json();
    const confId = prevData.confirmation_id || prevData.confirmationId;
    const placeRes = await orderPost(new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ confirmation_id: confId, acknowledged: prevData.requiredAcks || prevData.requires_acks || [] }),
    }));
    const orderData = await placeRes.json();

    const threadA = await loadOrCreateThread(userIdA);
    const threadId = threadA.id;

    const chatReqB = new Request('http://localhost:3000/api/chat', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenB}` },
      body: JSON.stringify({ threadId, messages: [{ role: 'user', content: 'Hi' }] }),
    });
    const chatResB = await chatPost(chatReqB);
    expect(chatResB.status).toBe(404);

    const badTrackReq = new Request(`http://localhost:3000/api/orders/${orderData.order_id}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    const badTrackRes = await orderGet(badTrackReq, { params: Promise.resolve({ id: orderData.order_id }) });
    expect(badTrackRes.status).toBe(404);

    const badStreamReq = new Request(`http://localhost:3000/api/orders/${orderData.order_id}/stream`, {
      method: 'GET',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    const badStreamRes = await orderStreamGet(badStreamReq, { params: Promise.resolve({ id: orderData.order_id }) });
    expect(badStreamRes.status).toBe(404);
  });
});
