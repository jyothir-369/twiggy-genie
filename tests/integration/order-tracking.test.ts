import { describe, it, expect } from 'vitest';
import { syncOrder, statusAt } from '@/domain/simulator';
import { db } from '@/db/client';
import { users, orders, orderEvents, restaurants, addresses, orderPreviews, chatThreads, apiTokens, orderItems } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import crypto from 'crypto';
import { GET as cronGet } from '@/app/api/cron/advance-orders/route';
import { GET as sseGet } from '@/app/api/orders/[id]/stream/route';
import { loadOrCreateThread } from '@/genie/state';
import { env } from '@/lib/env';

describe('Phase 5 G3 Final Acceptance Blockers Suite (Strict Validation)', () => {
  it('1. Verifies exact SSE framing with actual newline characters, parses frames, and rejects literal backslash-n', async () => {
    const userId = crypto.randomUUID();
    const restId = 'rest_sse_str_' + crypto.randomUUID().slice(0, 8);
    const addrId = crypto.randomUUID();
    const orderId = crypto.randomUUID();
    const prevId = 'cnf_' + crypto.randomUUID();

    try {
      await db.insert(users).values({ id: userId, city: 'Bengaluru', diet: 'veg' });
      await db.insert(restaurants).values({ id: restId, name: 'SSE Str Rest', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, avgPrepMin: 5 });
      await db.insert(addresses).values({ id: addrId, userId, line1: 'Addr', city: 'Bengaluru', lat: 12.9716, lng: 77.5946 });
      await db.insert(orderPreviews).values({ id: prevId, userId, cartId: crypto.randomUUID(), cartHash: 'hash', addressId: addrId, restaurantId: restId, totalPaise: 10000, snapshot: [], expiresAt: new Date(Date.now() + 600000) });

      await db.insert(orders).values({
        id: orderId, userId, restaurantId: restId, addressId: addrId, confirmationId: prevId,
        status: 'DELIVERED', subtotalPaise: 9000, deliveryFeePaise: 500, taxPaise: 500, totalPaise: 10000,
        prepMin: 5, travelMin: 10, etaMin: 15, placedAt: new Date(Date.now() - 60000),
      });

      const { generateApiToken } = await import('@/auth/tokens');
      const { rawToken, tokenHash } = generateApiToken();
      await db.insert(apiTokens).values({
        id: crypto.randomUUID(), userId, tokenHash, kind: 'eval', expiresAt: new Date(Date.now() + 3600000),
      });

      const req = new Request(`http://localhost:3000/api/orders/${orderId}/stream`, {
        headers: { authorization: `Bearer ${rawToken}` },
      });

      const res = await sseGet(req, { params: Promise.resolve({ id: orderId }) });
      expect(res.status).toBe(200);

      const reader = res.body?.getReader();
      expect(reader).toBeDefined();
      if (reader) {
        const decoder = new TextDecoder();
        const { value, done } = await reader.read();
        expect(done).toBe(false);
        expect(value).toBeDefined();
        const chunk = decoder.decode(value);
        expect(chunk.length).toBeGreaterThan(0);

        // Explicitly assert actual newline characters '\n' and reject literal backslash-n '\\n'
        expect(chunk).toContain('\n');
        expect(chunk).not.toContain('\\n');

        // Split response into frames using actual blank-line delimiter '\n\n'
        const frames = chunk.split('\n\n').filter(Boolean);
        expect(frames.length).toBeGreaterThan(0);

        for (const frame of frames) {
          const lines = frame.split('\n');
          const eventLine = lines.find((l: string) => l.startsWith('event:'));
          const dataLine = lines.find((l: string) => l.startsWith('data:'));
          expect(eventLine).toBeDefined();
          expect(dataLine).toBeDefined();

          const eventName = eventLine?.replace('event:', '').trim();
          const dataJson = dataLine?.replace('data:', '').trim();
          expect(eventName).toBeTruthy();
          expect(() => JSON.parse(dataJson!)).not.toThrow();
        }
      }
    } finally {
      await db.delete(orderEvents).where(eq(orderEvents.orderId, orderId));
      await db.delete(orders).where(eq(orders.id, orderId));
      await db.delete(orderPreviews).where(eq(orderPreviews.id, prevId));
      await db.delete(addresses).where(eq(addresses.id, addrId));
      await db.delete(restaurants).where(eq(restaurants.id, restId));
      await db.delete(apiTokens).where(eq(apiTokens.userId, userId));
      await db.delete(users).where(eq(users.id, userId));
    }
  });

  it('2. ETA accuracy under non-default simulation speed (SIM_SPEED=25)', async () => {
    const origSpeed = env.SIM_SPEED;
    (env.SIM_SPEED as any) = 25;

    const userId = crypto.randomUUID();
    const restId = 'rest_eta_str_' + crypto.randomUUID().slice(0, 8);
    const addrId = crypto.randomUUID();
    const orderId = crypto.randomUUID();
    const prevId = 'cnf_' + crypto.randomUUID();

    try {
      await db.insert(users).values({ id: userId, city: 'Bengaluru', diet: 'veg' });
      await db.insert(restaurants).values({ id: restId, name: 'Speed Str Rest', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, avgPrepMin: 5 });
      await db.insert(addresses).values({ id: addrId, userId, line1: 'Addr', city: 'Bengaluru', lat: 12.9716, lng: 77.5946 });
      await db.insert(orderPreviews).values({ id: prevId, userId, cartId: crypto.randomUUID(), cartHash: 'hash', addressId: addrId, restaurantId: restId, totalPaise: 10000, snapshot: [], expiresAt: new Date(Date.now() + 600000) });

      await db.insert(orders).values({
        id: orderId, userId, restaurantId: restId, addressId: addrId, confirmationId: prevId,
        status: 'PLACED', subtotalPaise: 9000, deliveryFeePaise: 500, taxPaise: 500, totalPaise: 10000,
        prepMin: 10, travelMin: 20, etaMin: 35, placedAt: new Date(),
      });

      const synced = await syncOrder(orderId, userId, new Date());
      expect(synced?.simSpeed).toBe(25);
      expect(synced?.etaRemainingMin).toBe(35);
    } finally {
      (env.SIM_SPEED as any) = origSpeed;
      await db.delete(orderEvents).where(eq(orderEvents.orderId, orderId));
      await db.delete(orders).where(eq(orders.id, orderId));
      await db.delete(orderPreviews).where(eq(orderPreviews.id, prevId));
      await db.delete(addresses).where(eq(addresses.id, addrId));
      await db.delete(restaurants).where(eq(restaurants.id, restId));
      await db.delete(users).where(eq(users.id, userId));
    }
  });

  it('3. Chat test: exact ordered status array, unique persisted event IDs, concurrent consistency, identical event IDs after reload, and zero duplicates', async () => {
    const userId = crypto.randomUUID();
    const threadId = crypto.randomUUID();
    const restId = 'rest_chat_str_' + crypto.randomUUID().slice(0, 8);
    const addrId = crypto.randomUUID();
    const orderId = crypto.randomUUID();
    const prevId = 'cnf_' + crypto.randomUUID();

    try {
      await db.insert(users).values({ id: userId, city: 'Bengaluru', diet: 'veg' });
      await db.insert(restaurants).values({ id: restId, name: 'Chat Str Rest', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, avgPrepMin: 5 });
      await db.insert(addresses).values({ id: addrId, userId, line1: 'Addr', city: 'Bengaluru', lat: 12.9716, lng: 77.5946 });
      await db.insert(orderPreviews).values({ id: prevId, userId, cartId: crypto.randomUUID(), cartHash: 'hash', addressId: addrId, restaurantId: restId, totalPaise: 10000, snapshot: [], expiresAt: new Date(Date.now() + 600000) });

      const placedAt = new Date(Date.now() - 60 * 60 * 1000);
      await db.insert(orders).values({
        id: orderId, userId, restaurantId: restId, addressId: addrId, confirmationId: prevId,
        status: 'PLACED', subtotalPaise: 9000, deliveryFeePaise: 500, taxPaise: 500, totalPaise: 10000,
        prepMin: 5, travelMin: 10, etaMin: 15, placedAt,
      });

      await db.execute(sql`
        INSERT INTO chat_threads (id, user_id, state, messages, updated_at)
        VALUES (${threadId}, ${userId}, '{"stage":"none"}'::jsonb, '[]'::jsonb, NOW())
      `);

      // Concurrent thread loads
      const [thread1, thread2] = await Promise.all([
        loadOrCreateThread(userId, threadId),
        loadOrCreateThread(userId, threadId),
      ]);

      const getNotifications = (t: any) => t.messages.filter((m: any) => m.metadata?.type === 'order_status_notification');
      const notifs1 = getNotifications(thread1);
      const notifs2 = getNotifications(thread2);

      expect(notifs1.length).toBeGreaterThan(0);
      expect(notifs1.length).toBe(notifs2.length);

      // Assert exact expected ordered status array
      const expectedStatuses = ['ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
      const statusesFound = notifs1.map((m: any) => m.metadata.status);
      expect(statusesFound).toEqual(expectedStatuses);

      // Compare concurrent thread results by notification event IDs
      const eventIds1 = notifs1.map((m: any) => m.metadata.eventId);
      const eventIds2 = notifs2.map((m: any) => m.metadata.eventId);
      expect(eventIds1).toEqual(eventIds2);

      // Assert unique persisted event IDs and zero duplicates
      const uniqueEventIds = new Set(eventIds1);
      expect(uniqueEventIds.size).toBe(eventIds1.length);

      // Verify identical event IDs and message count after reload
      const threadReload = await loadOrCreateThread(userId, threadId);
      const notifsReload = getNotifications(threadReload);
      const eventIdsReload = notifsReload.map((m: any) => m.metadata.eventId);
      expect(eventIdsReload).toEqual(eventIds1);
      expect(notifsReload.length).toBe(notifs1.length);
    } finally {
      await db.delete(chatThreads).where(eq(chatThreads.id, threadId));
      await db.delete(orderEvents).where(eq(orderEvents.orderId, orderId));
      await db.delete(orders).where(eq(orders.id, orderId));
      await db.delete(orderPreviews).where(eq(orderPreviews.id, prevId));
      await db.delete(addresses).where(eq(addresses.id, addrId));
      await db.delete(restaurants).where(eq(restaurants.id, restId));
      await db.delete(users).where(eq(users.id, userId));
    }
  });

  it('4. Cron security and active vs terminal order processing', async () => {
    const origSecret = env.CRON_SECRET;
    (env.CRON_SECRET as any) = 'cron-sec-str';

    const userId = crypto.randomUUID();
    const restId = 'rest_cron_str_' + crypto.randomUUID().slice(0, 8);
    const addrId = crypto.randomUUID();
    const activeOrderId = crypto.randomUUID();
    const terminalOrderId = crypto.randomUUID();
    const prev1 = 'cnf_' + crypto.randomUUID();
    const prev2 = 'cnf_' + crypto.randomUUID();

    try {
      await db.insert(users).values({ id: userId, city: 'Bengaluru', diet: 'veg' });
      await db.insert(restaurants).values({ id: restId, name: 'Cron Str Rest', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, avgPrepMin: 5 });
      await db.insert(addresses).values({ id: addrId, userId, line1: 'Addr', city: 'Bengaluru', lat: 12.9716, lng: 77.5946 });
      await db.insert(orderPreviews).values({ id: prev1, userId, cartId: crypto.randomUUID(), cartHash: 'h1', addressId: addrId, restaurantId: restId, totalPaise: 10000, snapshot: [], expiresAt: new Date(Date.now() + 600000) });
      await db.insert(orderPreviews).values({ id: prev2, userId, cartId: crypto.randomUUID(), cartHash: 'h2', addressId: addrId, restaurantId: restId, totalPaise: 10000, snapshot: [], expiresAt: new Date(Date.now() + 600000) });

      // Active order
      await db.insert(orders).values({
        id: activeOrderId, userId, restaurantId: restId, addressId: addrId, confirmationId: prev1,
        status: 'PLACED', subtotalPaise: 9000, deliveryFeePaise: 500, taxPaise: 500, totalPaise: 10000,
        prepMin: 5, travelMin: 10, etaMin: 15, placedAt: new Date(Date.now() - 30 * 60 * 1000),
      });

      // Terminal order (DELIVERED)
      await db.insert(orders).values({
        id: terminalOrderId, userId, restaurantId: restId, addressId: addrId, confirmationId: prev2,
        status: 'DELIVERED', subtotalPaise: 9000, deliveryFeePaise: 500, taxPaise: 500, totalPaise: 10000,
        prepMin: 5, travelMin: 10, etaMin: 15, placedAt: new Date(Date.now() - 60 * 60 * 1000),
      });

      // Test missing secret on server -> 500
      (env as any).CRON_SECRET = '';
      let res = await cronGet(new Request('http://localhost:3000/api/cron/advance-orders'));
      expect(res.status).toBe(500);

      // Restore secret for credential checks
      (env.CRON_SECRET as any) = 'cron-sec-str';

      // Missing credentials -> 401
      res = await cronGet(new Request('http://localhost:3000/api/cron/advance-orders'));
      expect(res.status).toBe(401);

      // Incorrect credentials -> 401
      res = await cronGet(new Request('http://localhost:3000/api/cron/advance-orders', {
        headers: { authorization: 'Bearer wrong' }
      }));
      expect(res.status).toBe(401);

      // Valid credentials -> 200 and processes active orders while leaving terminal orders untouched
      res = await cronGet(new Request('http://localhost:3000/api/cron/advance-orders', {
        headers: { authorization: 'Bearer cron-sec-str' }
      }));
      expect(res.status).toBe(200);

      const activeRes = await db.execute(sql`SELECT status FROM orders WHERE id = ${activeOrderId}`);
      expect((activeRes.rows?.[0] || activeRes[0])?.status).toBe('DELIVERED');

      const termRes = await db.execute(sql`SELECT status FROM orders WHERE id = ${terminalOrderId}`);
      expect((termRes.rows?.[0] || termRes[0])?.status).toBe('DELIVERED');
    } finally {
      (env.CRON_SECRET as any) = origSecret;
      await db.delete(orderEvents).where(eq(orderEvents.orderId, activeOrderId));
      await db.delete(orderEvents).where(eq(orderEvents.orderId, terminalOrderId));
      await db.delete(orders).where(eq(orders.id, activeOrderId));
      await db.delete(orders).where(eq(orders.id, terminalOrderId));
      await db.delete(orderPreviews).where(eq(orderPreviews.id, prev1));
      await db.delete(orderPreviews).where(eq(orderPreviews.id, prev2));
      await db.delete(addresses).where(eq(addresses.id, addrId));
      await db.delete(restaurants).where(eq(restaurants.id, restId));
      await db.delete(users).where(eq(users.id, userId));
    }
  });
});
