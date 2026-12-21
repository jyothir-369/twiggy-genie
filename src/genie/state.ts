import { db } from '@/db/client';
import { chatThreads, users, carts, cartItems, orders } from '@/db/schema';
import { eq, desc } from 'drizzle-orm';
import { GateState } from './gate';
import { clock } from '@/lib/clock';
import { DomainError } from '@/lib/errors';
import crypto from 'crypto';

export async function loadOrCreateThread(userId: string, threadId?: string) {
  if (threadId) {
    const [thread] = await db.select().from(chatThreads).where(eq(chatThreads.id, threadId));
    console.log('loadOrCreateThread: input userId:', userId, 'threadId:', threadId, 'found threadUserId:', thread?.userId);
    if (!thread) {
      throw new DomainError('NOT_FOUND', 'Thread not found.');
    }
    if (thread.userId !== userId) {
      throw new DomainError('NOT_FOUND', 'Thread not found.');
    }
    return thread;
  }

  const [newThread] = await db.insert(chatThreads).values({
    id: crypto.randomUUID(),
    userId,
    state: { stage: 'none' },
    messages: [],
  }).returning();

  return newThread;
}

export async function saveThread(threadId: string, state: GateState, messages: any[]) {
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
