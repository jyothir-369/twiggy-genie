import { db } from '@/db/client';
import { chatThreads, users, carts, cartItems, orders } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { GateState } from './gate';
import { clock } from '@/lib/clock';
import { DomainError } from '@/lib/errors';
import crypto from 'crypto';
import { sql } from 'drizzle-orm';

export async function loadOrCreateThread(userId: string, threadId?: string) {
  if (threadId) {
    const res = await db.execute(sql`SELECT * FROM chat_threads WHERE id = ${threadId} LIMIT 1`);
    const raw = res.rows?.[0] || res[0];
    if (!raw) {
      throw new DomainError('NOT_FOUND', 'Thread not found.');
    }
    const tUserId = raw.user_id || raw.userId;
    if (tUserId !== userId) {
      throw new DomainError('NOT_FOUND', 'Thread not found.');
    }
    return {
      id: raw.id,
      userId: tUserId,
      state: typeof raw.state === 'string' ? JSON.parse(raw.state) : (raw.state || {}),
      messages: typeof raw.messages === 'string' ? JSON.parse(raw.messages) : (raw.messages || []),
      updatedAt: new Date(raw.updated_at || raw.updatedAt || Date.now()),
    };
  }

  const id = crypto.randomUUID();
  await db.execute(sql`
    INSERT INTO chat_threads (id, user_id, state, messages, updated_at)
    VALUES (${id}, ${userId}, ${JSON.stringify({ stage: 'none' })}::jsonb, ${JSON.stringify([])}::jsonb, NOW())
  `);

  return { id, userId, state: { stage: 'none' }, messages: [] };
}

export async function saveThread(threadId: string, state: GateState, messages: any[]) {
  await db.execute(sql`
    UPDATE chat_threads
    SET state = ${JSON.stringify(state)}::jsonb,
        messages = ${JSON.stringify(messages)}::jsonb,
        updated_at = NOW()
    WHERE id = ${threadId}
  `);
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
