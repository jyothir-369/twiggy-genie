import { clock } from '@/lib/clock';
import { env } from '@/lib/env';
import { db } from '@/db/client';
import { orders, orderEvents } from '@/db/schema';
import { eq } from 'drizzle-orm';

export type Status = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

const offsets = (o: { prepMin?: number; travelMin?: number }) => ({
  PLACED: 0,
  ACCEPTED: 1,
  PREPARING: 2,
  OUT_FOR_DELIVERY: 2 + (o.prepMin || 20),
  DELIVERED: 2 + (o.prepMin || 20) + (o.travelMin || 30),
});

export function statusAt(o: { status: Status; prepMin?: number; travelMin?: number; placedAt: Date }, now: Date = clock.now()): Status {
  if (o.status === 'CANCELLED') return 'CANCELLED';
  const simMin = ((+now - +o.placedAt) / 60000) * env.SIM_SPEED;
  const t = offsets(o);
  return (['DELIVERED', 'OUT_FOR_DELIVERY', 'PREPARING', 'ACCEPTED', 'PLACED'] as const).find(s => simMin >= t[s])!;
}

export function computeCurrentOrderStatus(o: { status: Status; prepMin?: number; travelMin?: number; placedAt: Date }, now: Date = clock.now()): Status {
  return statusAt(o, now);
}

export async function syncOrder(orderId: string, now: Date = clock.now()) {
  const [order] = await db.select().from(orders).where(eq(orders.id, orderId));
  if (!order || order.status === 'CANCELLED') return order;

  const currentSimStatus = statusAt(order, now);
  if (currentSimStatus !== order.status) {
    await db.update(orders).set({ status: currentSimStatus }).where(eq(orders.id, orderId));
    await db.insert(orderEvents).values({
      orderId,
      status: currentSimStatus,
      at: now,
    }).onConflictDoNothing();
  }
  return { ...order, status: currentSimStatus };
}
