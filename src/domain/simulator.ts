import { clock } from '@/lib/clock';
import { env } from '@/lib/env';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';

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
  const res = await db.execute(sql`SELECT * FROM orders WHERE id = ${orderId}`);
  const raw = res.rows?.[0] || res[0];
  if (!raw) return null;

  const order = {
    id: raw.id,
    userId: raw.user_id || raw.userId,
    restaurantId: raw.restaurant_id || raw.restaurantId,
    addressId: raw.address_id || raw.addressId,
    status: raw.status as Status,
    prepMin: raw.prep_min || raw.prepMin || 20,
    travelMin: raw.travel_min || raw.travelMin || 30,
    etaMin: raw.eta_min || raw.etaMin || 50,
    placedAt: new Date(raw.placed_at || raw.placedAt),
  };

  if (order.status === 'CANCELLED') return order;

  const currentSimStatus = statusAt(order, now);
  if (currentSimStatus !== order.status) {
    await db.execute(sql`UPDATE orders SET status = ${currentSimStatus} WHERE id = ${orderId}`);
    await db.execute(sql`
      INSERT INTO order_events (id, order_id, status, at)
      VALUES (${crypto.randomUUID()}, ${orderId}, ${currentSimStatus}, NOW())
      ON CONFLICT DO NOTHING
    `);
  }
  return { ...order, status: currentSimStatus };
}
