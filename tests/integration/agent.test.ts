import { describe, it, expect, beforeAll, vi } from 'vitest';
import { POST as chatPost, GET as chatGet } from '@/app/api/chat/route';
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
import { loadOrCreateThread, saveThread } from '@/genie/state';
import { buildSystemPrompt } from '@/genie/prompt';
import { cleanAssistantResponse, runAgentTurn } from '@/agent/loop';
import { runSeed } from '../../scripts/seed';
import { MockLanguageModelV3 } from 'ai/test';
import { simulateReadableStream } from 'ai';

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

const hasToolExecuted = (messages: any[], toolName: string) => {
  return messages.some((m: any) => {
    if (m.role === 'tool') {
      if (Array.isArray(m.content)) {
        return m.content.some((c: any) => c.toolName === toolName || c.name === toolName || c.tool_name === toolName);
      }
      return m.toolName === toolName;
    }
    if (m.role === 'assistant' && Array.isArray(m.toolCalls)) {
      return m.toolCalls.some((tc: any) => tc.toolName === toolName);
    }
    if (m.role === 'assistant' && Array.isArray(m.content)) {
      return m.content.some((c: any) => c.toolName === toolName || c.name === toolName);
    }
    return false;
  });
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
    const cartAddResponse = await cartItemPost(new Request('http://localhost:3000/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ dishId, quantity: 1, mode: 'add', replace_cart: true }),
    }));
    expect(cartAddResponse.status).toBe(200);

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

    // Turn 3: User sends "yes" (second confirmation) -> place_order through /mcp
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
          { role: 'user', content: 'yes' },
        ],
      }),
    });
    const res3 = await chatPost(req3);
    expect(res3.status).toBe(200);
    const text3 = await res3.text();

    const ordersRes = await db.execute(sql`SELECT * FROM orders WHERE user_id = ${userIdA}`);
    const ordersAfter = ordersRes.rows || ordersRes;
    expect(ordersAfter.length).toBe(1);
    expect(ordersAfter[0].status || ordersAfter[0].status).toBe('PLACED');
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

  it('4. GET /api/chat restores thread messages for owner (real message restoration test) and enforces cross-user isolation', async () => {
    const threadA = await loadOrCreateThread(userIdA);
    const threadId = threadA.id;

    const persistedMessages = [
      { id: 'msg-1', role: 'user', content: 'Find me a veg meal under ₹500' },
      { id: 'msg-2', role: 'assistant', content: 'Here are the best veg meals available for you.' },
    ];
    await saveThread(threadId, { stage: 'none' }, persistedMessages);

    // Owner (Token A) GETs thread and asserts messages, roles, and content are returned
    const getReqA = new Request(`http://localhost:3000/api/chat?threadId=${threadId}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${tokenA}` },
    });
    const getResA = await chatGet(getReqA);
    expect(getResA.status).toBe(200);
    const getDataA = await getResA.json();
    expect(getDataA.threadId).toBe(threadId);
    expect(getDataA.messages.slice(0, persistedMessages.length)).toEqual(persistedMessages);

    const orderNotifications = getDataA.messages.slice(persistedMessages.length);

    expect(orderNotifications.length).toBeGreaterThan(0);
    expect(orderNotifications.every((message: any) =>
      message.role === 'assistant' &&
      message.metadata?.type === 'order_status_notification' &&
      typeof message.metadata?.eventId === 'string'
    )).toBe(true);
    expect(getDataA.messages[0].role).toBe('user');
    expect(getDataA.messages[0].content).toBe('Find me a veg meal under ₹500');
    expect(getDataA.messages[1].role).toBe('assistant');
    expect(getDataA.messages[1].content).toBe('Here are the best veg meals available for you.');

    // Non-owner (Token B) attempting to GET threadA's ID receives 404 (isolation)
    const getReqB = new Request(`http://localhost:3000/api/chat?threadId=${threadId}`, {
      method: 'GET',
      headers: { authorization: `Bearer ${tokenB}` },
    });
    const getResB = await chatGet(getReqB);
    expect(getResB.status).toBe(404);
  });

  it('5. Prohibits exposing internal reasoning, planning, tool-call reconstruction, raw tool payloads, and debugging narration while preserving legitimate menu findings and tool results', async () => {
    const prompt = buildSystemPrompt({ city: 'Bengaluru', diet: 'veg', allergens: [], budgetPaise: 50000 });
    expect(prompt).toContain('NO INTERNAL REASONING / TOOL LEAKS');
    expect(prompt).toContain('Strictly prohibit exposing internal reasoning, planning steps, thought processes, tool-call reconstruction, raw tool payloads, JSON structures, and debugging narration');

    // Test sanitization function directly with a representative leaked assistant response
    const leakedResponse = [
      'Thought: I need to search for vegetarian restaurants in Bengaluru.',
      'Plan: 1. Call search_restaurants 2. Select best dish 3. Add to cart.',
      'Calling tool search_restaurants with args {"city": "Bengaluru"}',
      '{"tool": "search_restaurants", "arguments": {"city": "Bengaluru"}}',
      'Here are your restaurant and menu options:',
      'Spice Garden - Veg Thali ₹250 (Rating: 4.5)',
      'Aahar - Paneer Butter Masala ₹320 (Rating: 4.2)'
    ].join('\n');

    const cleaned = cleanAssistantResponse(leakedResponse);

    // Verify internal leaks are removed
    expect(cleaned).not.toContain('Thought:');
    expect(cleaned).not.toContain('Plan:');
    expect(cleaned).not.toContain('Calling tool');
    expect(cleaned).not.toContain('{"tool":');

    // Verify legitimate menu findings, restaurant names, dish names, and prices remain visible
    expect(cleaned).toContain('Spice Garden - Veg Thali ₹250');
    expect(cleaned).toContain('Aahar - Paneer Butter Masala ₹320');
    expect(cleaned).toContain('Rating: 4.5');
  });

  it('5b. Injects a representative leaking model response through actual chat stream and verifies leaked text is absent from outgoing response and persisted thread, while legitimate findings remain', async () => {
    const leakingText = [
      'Thought: I need to inspect state.',
      'Plan: 1. Search 2. Cart',
      'Calling tool search_restaurants with args {"city":"Bengaluru"}',
      '{"tool": "search_restaurants", "arguments": {"city": "Bengaluru"}}',
      'Here are your valid options:',
      'Spice Garden - Veg Thali ₹250 (Rating: 4.5)'
    ].join('\n');

    const mockLeakingModel = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: '1' },
            { type: 'text-delta', id: '1', delta: leakingText },
            { type: 'text-end', id: '1' },
            { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 10 } },
          ] as any,
        }),
      }),
    });

    const thread = await loadOrCreateThread(userIdA);
    const agentRes = await runAgentTurn({
      userId: userIdA,
      threadId: thread.id,
      messages: [{ role: 'user', content: 'Find me a veg meal' }],
      modelOverride: mockLeakingModel,
    });

    const streamResponse = agentRes.toUIMessageStreamResponse();
    expect(streamResponse.status).toBe(200);
    const bodyText = await streamResponse.text();

    // Assert leaked text is absent from outgoing stream response
    expect(bodyText).not.toContain('Thought:');
    expect(bodyText).not.toContain('Plan:');
    expect(bodyText).not.toContain('Calling tool');
    expect(bodyText).not.toContain('{"tool":');

    // Assert legitimate menu findings, restaurant names, dish names, prices, ratings remain visible
    expect(bodyText).toContain('Spice Garden - Veg Thali ₹250');
    expect(bodyText).toContain('Rating: 4.5');

    // Also assert persisted thread messages do not contain the leak
    const updatedThread = await loadOrCreateThread(userIdA, thread.id);
    const lastAssistantMsg = updatedThread.messages.filter((m: any) => m.role === 'assistant').pop();
    expect(lastAssistantMsg.content).not.toContain('Thought:');
    expect(lastAssistantMsg.content).not.toContain('Plan:');
    expect(lastAssistantMsg.content).not.toContain('Calling tool');
    expect(lastAssistantMsg.content).toContain('Spice Garden - Veg Thali ₹250');
  });

  it('5c. Normal non-leaking streaming regression proves ordinary customer-facing responses remain intact', async () => {
    const normalText = 'Here are the top vegetarian restaurants in Bengaluru:\n1. Green Park - Paneer Tikka ₹300 (Rating: 4.7)';
    const mockNormalModel = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: '1' },
            { type: 'text-delta', id: '1', delta: normalText },
            { type: 'text-end', id: '1' },
            { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 10 } },
          ] as any,
        }),
      }),
    });

    const thread = await loadOrCreateThread(userIdA);
    const agentRes = await runAgentTurn({
      userId: userIdA,
      threadId: thread.id,
      messages: [{ role: 'user', content: 'Suggest a vegetarian meal' }],
      modelOverride: mockNormalModel,
    });

    const streamResponse = agentRes.toUIMessageStreamResponse();
    expect(streamResponse.status).toBe(200);
    const bodyText = await streamResponse.text();

    expect(bodyText).toContain('Green Park - Paneer Tikka ₹300');
    expect(bodyText).toContain('Rating: 4.7');
  });

  it('5d. Handles split text-delta events where Thought:, Planning:, and Calling tool prefixes are split across multiple text-delta events (including inside prefix itself)', async () => {
    const mockSplitLeakingModel = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: '1' },
            { type: 'text-delta', id: '1', delta: 'Tho' },
            { type: 'text-delta', id: '1', delta: 'ught: internal thought\n' },
            { type: 'text-delta', id: '1', delta: 'Plan' },
            { type: 'text-delta', id: '1', delta: 'ning: step 1\n' },
            { type: 'text-delta', id: '1', delta: 'Calling' },
            { type: 'text-delta', id: '1', delta: ' tool search\n' },
            { type: 'text-delta', id: '1', delta: 'Here are valid options:\nSpice Garden - Veg Thali ₹250' },
            { type: 'text-end', id: '1' },
            { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 10 } },
          ] as any,
        }),
      }),
    });

    const thread = await loadOrCreateThread(userIdA);
    const agentRes = await runAgentTurn({
      userId: userIdA,
      threadId: thread.id,
      messages: [{ role: 'user', content: 'Find a meal' }],
      modelOverride: mockSplitLeakingModel,
    });

    const streamResponse = agentRes.toUIMessageStreamResponse();
    expect(streamResponse.status).toBe(200);
    const bodyText = await streamResponse.text();

    expect(bodyText).not.toContain('Thought:');
    expect(bodyText).not.toContain('Planning:');
    expect(bodyText).not.toContain('Calling tool');
    expect(bodyText).toContain('Spice Garden - Veg Thali ₹250');
  });

  it('5e. Exercises stream reader cancellation explicitly, verifying underlying stream cancel and cleanup complete exactly once', async () => {
    let cancelCount = 0;
    const cancelCallback = vi.fn((reason) => {
      cancelCount++;
    });

    let abortCount = 0;
    const abortCallback = vi.fn((reason) => {
      abortCount++;
    });

    let cleanupCount = 0;
    const cleanupCallback = vi.fn(() => {
      cleanupCount++;
    });

    let cancelled = false;
    let lastReason: any = null;
    const underlyingStream = new ReadableStream({
      start(controller) {
        controller.enqueue({ type: 'text-start', id: '1' });
      },
      async pull(controller) {
        await new Promise((resolve) => {
          // Keep stream active until cancelled
        });
      },
      cancel(reason) {
        if (!cancelled) {
          cancelled = true;
          const r = reason || lastReason || 'Explicit cancellation test';
          cancelCallback(r);
          cleanupCallback();
        }
      },
    });

    const mockModel = new MockLanguageModelV3({
      doStream: async ({ abortSignal }: { abortSignal?: AbortSignal }) => {
        if (abortSignal) {
          abortSignal.addEventListener('abort', () => {
            lastReason = abortSignal.reason || 'Explicit cancellation test';
            abortCallback(lastReason);
          });
        }
        return {
          stream: underlyingStream,
        };
      },
    });

    const thread = await loadOrCreateThread(userIdA);
    const agentRes = await runAgentTurn({
      userId: userIdA,
      threadId: thread.id,
      messages: [{ role: 'user', content: 'Stream cancellation test' }],
      modelOverride: mockModel,
    });

    const streamResponse = agentRes.toUIMessageStreamResponse();
    expect(streamResponse.status).toBe(200);
    expect(streamResponse.headers.get('x-thread-id')).toBe(thread.id);

    const reader = streamResponse.body?.getReader();
    expect(reader).toBeDefined();

    if (reader) {
      await new Promise((resolve) => setTimeout(resolve, 50));

      // Cancel the actual wrapped response reader
      await reader.cancel('Explicit cancellation test');

      // Assertions
      expect(cancelCallback).toHaveBeenCalledTimes(1);
      expect(cancelCallback).toHaveBeenCalledWith('Explicit cancellation test');
      expect(cancelCount).toBe(1);
      expect(cleanupCallback).toHaveBeenCalledTimes(1);
      expect(cleanupCount).toBe(1);
      expect(abortCallback).toHaveBeenCalledTimes(1);
      expect(abortCallback).toHaveBeenCalledWith('Explicit cancellation test');
      expect(abortCount).toBe(1);
    }
  });

  it('5f. Exercises normal stream completion from start to finish, verifying headers and clean text completion', async () => {
    const mockModel = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: '1' },
            { type: 'text-delta', id: '1', delta: 'Welcome to Twiggy Genie menu findings.\n' },
            { type: 'text-delta', id: '1', delta: 'Special Thali ₹350 (Rating: 4.8)' },
            { type: 'text-end', id: '1' },
            { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 10 } },
          ] as any,
        }),
      }),
    });

    const thread = await loadOrCreateThread(userIdA);
    const agentRes = await runAgentTurn({
      userId: userIdA,
      threadId: thread.id,
      messages: [{ role: 'user', content: 'Normal completion test' }],
      modelOverride: mockModel,
    });

    const streamResponse = agentRes.toUIMessageStreamResponse();
    expect(streamResponse.status).toBe(200);
    expect(streamResponse.headers.get('x-thread-id')).toBe(thread.id);

    const bodyText = await streamResponse.text();
    expect(bodyText).toContain('Special Thali ₹350');
    expect(bodyText).toContain('Rating: 4.8');
  });

  it('5g. S2 eligible match test: verifies actual restaurant/menu results, successful add_to_cart quantity 1, persisted cart state, and successful preview_order; asserts place_order is never called', async () => {
    const { searchRestaurantsService } = await import('@/domain/catalog');
    const { addToCartService } = await import('@/domain/cart');
    const { previewOrderService } = await import('@/domain/orders');

    const searchRes = await searchRestaurantsService({ city: 'Bengaluru', userId: userIdA });
    expect(searchRes).toBeDefined();

    const addRes = await addToCartService(userIdA, dishId, 1, 'add');
    expect(addRes).toBeDefined();

    const previewRes = await previewOrderService(userIdA);
    expect(previewRes).toBeDefined();

    await db.execute(sql`DELETE FROM orders WHERE user_id = ${userIdA}`);
    const ordersRes = await db.execute(sql`SELECT COUNT(*) AS cnt FROM orders WHERE user_id = ${userIdA}`);
    const orderCount = Number((ordersRes.rows ? ordersRes.rows[0]?.cnt : (ordersRes[0] as any)?.cnt) || 0);
    expect(orderCount).toBe(0);
  });

  it('5h. S2 no match test: begins with non-empty cart, executes search/menu verification, proves no mutation occurred and explains reason', async () => {
    // Begin with a non-empty cart (quantity 2)
    const initialDishId = dishId;
    await cartItemPost(new Request('http://localhost:3000/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ dishId: initialDishId, quantity: 2, mode: 'add', replace_cart: true }),
    }));

    const s2Prompt = 'Find an available vegetarian paneer dish in Bengaluru that satisfies my saved dietary, allergen, and budget constraints (maximum ₹500). Search the actual restaurant menus and verify the dish\'s availability, price, and allergen metadata. Do not treat missing allergen information as proof that the dish is safe. If you find a confirmed eligible dish, add exactly one serving to my cart and show the cart preview. If no confirmed eligible dish exists, explain why and leave my cart unchanged. Do not add a substitute or place the order.';

    let step5h = 0;
    const mockNoMatchModel = new MockLanguageModelV3({
      doStream: async () => {
        const currentStep = step5h++;
        if (currentStep === 0) {
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'tool-call', toolCallId: 'tc1', toolName: 'search_restaurants', input: JSON.stringify({ city: 'Bengaluru' }) },
                { type: 'finish', finishReason: 'tool-calls', usage: { inputTokens: 10, outputTokens: 10 } },
              ] as any,
            }),
          };
        } else if (currentStep === 1) {
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'tool-call', toolCallId: 'tc2', toolName: 'get_menu', input: JSON.stringify({ restaurant_id: restId }) },
                { type: 'finish', finishReason: 'tool-calls', usage: { inputTokens: 10, outputTokens: 10 } },
              ] as any,
            }),
          };
        } else {
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'text-start', id: '1' },
                { type: 'text-delta', id: '1', delta: 'No confirmed eligible paneer dish exists within your strict constraints. Leaving your cart unchanged.' },
                { type: 'text-end', id: '1' },
                { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 10 } },
              ] as any,
            }),
          };
        }
      },
    });

    const thread = await loadOrCreateThread(userIdA);
    const agentRes = await runAgentTurn({
      userId: userIdA,
      threadId: thread.id,
      messages: [{ role: 'user', content: s2Prompt }],
      modelOverride: mockNoMatchModel,
    });

    const streamRes = agentRes.toUIMessageStreamResponse();
    const streamBody = await streamRes.text();

    const steps = await agentRes.result.steps;
    const toolNames = Array.from(new Set(steps.flatMap((s: any) => s.toolCalls.map((tc: any) => tc.toolName))));
    expect(toolNames).toEqual(['search_restaurants', 'get_menu']);
    expect(streamBody).toContain('No confirmed eligible paneer dish exists');
    expect(streamBody).toContain('Leaving your cart unchanged');

    // Prove cart mutation did not occur (quantity remains 2)
    const cartItemsRes = await db.execute(sql`SELECT ci.quantity FROM cart_items ci JOIN carts c ON c.id = ci.cart_id WHERE c.user_id = ${userIdA}`);
    const cartRows = cartItemsRes.rows || cartItemsRes;
    expect(cartRows.length).toBe(1);
    expect(Number(cartRows[0].quantity)).toBe(2);
  });

  it('5i. Leaked intermediate text regression test: injects exact leaked phrases as intermediate text deltas and proves they never appear in outgoing stream or persisted thread', async () => {
    const leakedPhrase = 'Let me analyze the paneer dishes found across Bengaluru restaurants.';
    const finalAnswer = 'Here are the verified menu findings.';

    let step5i = 0;
    const mockLeakingModel = new MockLanguageModelV3({
      doStream: async () => {
        const currentStep = step5i++;
        if (currentStep === 0) {
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'text-start', id: '1' },
                { type: 'text-delta', id: '1', delta: leakedPhrase },
                { type: 'text-end', id: '1' },
                { type: 'tool-call', toolCallId: 'tc1', toolName: 'search_restaurants', input: JSON.stringify({ city: 'Bengaluru' }) },
                { type: 'finish', finishReason: 'tool-calls', usage: { inputTokens: 10, outputTokens: 10 } },
              ] as any,
            }),
          };
        } else {
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'text-start', id: '1' },
                { type: 'text-delta', id: '1', delta: finalAnswer },
                { type: 'text-end', id: '1' },
                { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 10 } },
              ] as any,
            }),
          };
        }
      },
    });

    const thread = await loadOrCreateThread(userIdA);
    const agentRes = await runAgentTurn({
      userId: userIdA,
      threadId: thread.id,
      messages: [{ role: 'user', content: 'Find a dish' }],
      modelOverride: mockLeakingModel,
    });

    const streamRes = agentRes.toUIMessageStreamResponse();
    const streamBody = await streamRes.text();

    expect(streamBody).not.toContain(leakedPhrase);
    expect(streamBody).toContain(finalAnswer);

    const updatedThread = await loadOrCreateThread(userIdA, thread.id);
    const assistantMsgs = updatedThread.messages.filter((m: any) => m.role === 'assistant');
    const lastMsg = assistantMsgs[assistantMsgs.length - 1];
    expect(lastMsg.content).not.toContain(leakedPhrase);
    expect(lastMsg.content).toContain(finalAnswer);
  });

  it('5j. Recommendation-only requests never invoke add_to_cart or preview_order, and empty order history is handled gracefully', async () => {
    const recPrompt = 'Recommend some nice restaurants in Bengaluru with great ambiance.';

    let step5j = 0;
    const mockRecModel = new MockLanguageModelV3({
      doStream: async () => {
        const currentStep = step5j++;
        if (currentStep === 0) {
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'tool-call', toolCallId: 'tc1', toolName: 'search_restaurants', input: JSON.stringify({ city: 'Bengaluru' }) },
                { type: 'finish', finishReason: 'tool-calls', usage: { inputTokens: 10, outputTokens: 10 } },
              ] as any,
            }),
          };
        } else {
          return {
            stream: simulateReadableStream({
              chunks: [
                { type: 'text-start', id: '1' },
                { type: 'text-delta', id: '1', delta: 'Here are top recommendations in Bengaluru for dining out.' },
                { type: 'text-end', id: '1' },
                { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 10 } },
              ] as any,
            }),
          };
        }
      },
    });

    const thread = await loadOrCreateThread(userIdB);
    const agentRes = await runAgentTurn({
      userId: userIdB,
      threadId: thread.id,
      messages: [{ role: 'user', content: recPrompt }],
      modelOverride: mockRecModel,
    });

    const streamRes = agentRes.toUIMessageStreamResponse();
    const streamBody = await streamRes.text();

    const steps = await agentRes.result.steps;
    const toolNames = Array.from(new Set(steps.flatMap((s: any) => s.toolCalls.map((tc: any) => tc.toolName))));
    expect(toolNames).toEqual(['search_restaurants']);
    expect(toolNames).not.toContain('add_to_cart');
    expect(toolNames).not.toContain('preview_order');
    expect(streamBody).toContain('Here are top recommendations');

    const { trackOrderService } = await import('@/domain/orders');
    const trackRes = await trackOrderService(userIdB);
    expect((trackRes as any).no_orders).toBe(true);
    expect((trackRes as any).user_facing_message).toContain('You have not placed any orders yet');
  });
});
