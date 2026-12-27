import { db } from '@/db/client';
import { chatThreads, users, carts, cartItems, orders } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { GateState } from './gate';
import { clock } from '@/lib/clock';
import { DomainError } from '@/lib/errors';
import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { syncOrder } from '@/domain/simulator';

export async function loadOrCreateThread(userId: string, threadId?: string) {
  if (threadId) {
    return await db.transaction(async (tx: any) => {
      const res = await tx.execute(sql`SELECT * FROM chat_threads WHERE id = ${threadId} FOR UPDATE`);
      const raw = res.rows?.[0] || res[0];
      if (!raw) {
        throw new DomainError('NOT_FOUND', 'Thread not found.');
      }
      const tUserId = raw.user_id || raw.userId;
      if (tUserId !== userId) {
        throw new DomainError('NOT_FOUND', 'Thread not found.');
      }
      let stateVal = raw.state;
      if (typeof stateVal === 'string') {
        try { stateVal = JSON.parse(stateVal); } catch { stateVal = {}; }
      }
      stateVal = stateVal && typeof stateVal === 'object' ? stateVal : { stage: 'none' };

      let messagesVal = raw.messages;
      if (typeof messagesVal === 'string') {
        try { messagesVal = JSON.parse(messagesVal); } catch { messagesVal = []; }
      }
      messagesVal = Array.isArray(messagesVal) ? messagesVal : [];

      // Read persisted order_events and deliver every missing transition in chronological order.
      // Do not silently swallow failures; propagate or report without returning a misleading result.
      const activeOrdersRes = await tx.execute(sql`
        SELECT id, status, placed_at AS "placedAt", prep_min AS "prepMin", travel_min AS "travelMin"
        FROM orders
        WHERE user_id = ${userId}
      `);
      const activeOrders = activeOrdersRes.rows || activeOrdersRes;
      stateVal.notifiedStatuses = stateVal.notifiedStatuses || {};
      stateVal.notifiedEvents = stateVal.notifiedEvents || {};
      let messagesUpdated = false;

      for (const ord of activeOrders) {
        const orderId = (ord as any).id;
        await syncOrder(orderId, userId, clock.now());

        const eventsRes = await tx.execute(sql`
          SELECT id, status, at FROM order_events
          WHERE order_id = ${orderId}
          ORDER BY at ASC
        `);
        const events = eventsRes.rows || eventsRes;

        for (const ev of events) {
          const eventId = ev.id;
          const evStatus = ev.status;
          // Use the persisted event ID as the deduplication key (never substitute orderId:status)
          const identityKey = eventId;

          if (!stateVal.notifiedEvents[identityKey]) {
            stateVal.notifiedEvents[identityKey] = true;
            stateVal.notifiedStatuses[orderId] = evStatus;

            const notificationMsg = {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: `[Order Status Update] Order #${orderId.slice(0, 8)} status progressed to ${evStatus.replace(/_/g, ' ')}.`,
              metadata: { type: 'order_status_notification', orderId, status: evStatus, eventId },
            };
            messagesVal.push(notificationMsg);
            messagesUpdated = true;
          }
        }
      }

      if (messagesUpdated) {
        await tx.execute(sql`
          UPDATE chat_threads
          SET state = ${JSON.stringify(stateVal)}::jsonb, messages = ${JSON.stringify(messagesVal)}::jsonb, updated_at = NOW()
          WHERE id = ${threadId}
        `);
      }

      return {
        id: raw.id,
        userId: tUserId,
        state: stateVal || { stage: 'none' },
        messages: messagesVal || [],
        updatedAt: new Date(raw.updated_at || raw.updatedAt || Date.now()),
      };
    });
  }

  const id = crypto.randomUUID();
  const initialState = JSON.stringify({ stage: 'none' });
  const initialMessages = JSON.stringify([]);
  await db.execute(sql`
    INSERT INTO users (id, city, diet)
    VALUES (${userId}, 'Bengaluru', 'veg')
    ON CONFLICT (id) DO NOTHING
  `);
  await db.execute(sql`
    INSERT INTO chat_threads (id, user_id, state, messages, updated_at)
    VALUES (${id}, ${userId}, ${initialState}::jsonb, ${initialMessages}::jsonb, NOW())
  `);

  return { id, userId, state: { stage: 'none' }, messages: [] };
}

export async function saveThread(threadId: string, state: GateState, messages: any[], executionId?: string, previewId?: string, cartHash?: string) {
  const res = await db.execute(sql`SELECT user_id, state FROM chat_threads WHERE id = ${threadId} LIMIT 1`);
  const raw = res.rows?.[0] || res[0];
  const userId = raw?.user_id || raw?.userId;
  let oldState: any = raw?.state;
  if (typeof oldState === 'string') {
    try { oldState = JSON.parse(oldState); } catch { oldState = { stage: 'none' }; }
  }
  const fromStage = oldState?.stage || 'none';
  const toStage = state?.stage || 'none';

  if (fromStage !== toStage && userId) {
    const transId = crypto.randomUUID();
    await db.execute(sql`
      INSERT INTO gate_transitions (id, thread_id, user_id, execution_id, preview_id, cart_hash, from_stage, to_stage, at)
      VALUES (${transId}, ${threadId}, ${userId}, ${executionId || 'exec-runtime'}, ${previewId || state?.pending?.confirmationId || null}, ${cartHash || null}, ${fromStage}, ${toStage}, NOW())
    `);
  }

  await db.update(chatThreads)
    .set({
      state,
      messages,
      updatedAt: clock.now(),
    })
    .where(eq(chatThreads.id, threadId));
}

export async function buildContextBlock(userId: string): Promise<string> {
  const [user] = await db.select().from(users).where(eq(users.id, userId));
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));

  let cartItemsList: any[] = [];
  if (cart) {
    cartItemsList = await db.select().from(cartItems).where(eq(cartItems.cartId, cart.id));
  }

  const recentOrders = await db.select().from(orders).where(eq(orders.userId, userId)).orderBy(desc(orders.placedAt)).limit(3);

  const now = clock.now();
  const timeStr = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const dateStr = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'full' }).format(now);

  return `
[SYSTEM STATE CONTEXT]
Current Date & Time: ${dateStr}, ${timeStr} IST
User Profile: City=${user?.city}, Diet=${user?.diet}, Allergens=${JSON.stringify(user?.allergens)}, Budget=₹${(user?.budgetPaise || 50000) / 100}
Active Cart Restaurant: ${cart?.restaurantId || 'None'}
Cart Items Count: ${cartItemsList.length}
Recent Orders: ${recentOrders.length > 0 ? recentOrders.map((o: any) => `ID=${o.id} Status=${o.status} Total=₹${o.totalPaise / 100}`).join('; ') : 'None'}
`;
}
