import { clock } from '@/lib/clock';
import { env } from '@/lib/env';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';
import { DomainError } from '@/lib/errors';

export type Status = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

const STATUS_SEQUENCE: Status[] = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];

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

export async function syncOrder(orderId: string, userId: string, now: Date = clock.now()) {
  if (!userId) {
    throw new DomainError('UNAUTHENTICATED', 'User ID is required for order synchronization.');
  }

  return await db.transaction(async (tx: any) => {
    const res = await tx.execute(sql`SELECT * FROM orders WHERE id = ${orderId} FOR UPDATE`);
    const raw = res.rows?.[0] || res[0];
    if (!raw) return null;
    const orderUserId = raw.user_id || raw.userId;
    if (orderUserId !== userId) {
      throw new DomainError('NOT_FOUND', 'Order not found.');
    }

    if (raw.status === 'CANCELLED') {
      return {
        id: raw.id,
        userId: orderUserId,
        restaurantId: raw.restaurant_id || raw.restaurantId,
        addressId: raw.address_id || raw.addressId,
        status: 'CANCELLED',
        prepMin: raw.prep_min || raw.prepMin || 20,
        travelMin: raw.travel_min || raw.travelMin || 30,
        etaMin: raw.eta_min || raw.etaMin || 50,
        placedAt: new Date(raw.placed_at || raw.placedAt),
        etaRemainingMin: 0,
        simSpeed: env.SIM_SPEED,
      };
    }

    const order = {
      id: raw.id,
      userId: orderUserId,
      restaurantId: raw.restaurant_id || raw.restaurantId,
      addressId: raw.address_id || raw.addressId,
      status: raw.status as Status,
      prepMin: raw.prep_min || raw.prepMin || 20,
      travelMin: raw.travel_min || raw.travelMin || 30,
      etaMin: raw.eta_min || raw.etaMin || 50,
      placedAt: new Date(raw.placed_at || raw.placedAt),
    };

    const currentSimStatus = statusAt(order, now);
    const currentIndex = STATUS_SEQUENCE.indexOf(order.status);
    const targetIndex = STATUS_SEQUENCE.indexOf(currentSimStatus);

    if (targetIndex > currentIndex && raw.status !== 'CANCELLED') {
      const tOffsets = offsets(order);
      for (let i = currentIndex + 1; i <= targetIndex; i++) {
        const nextStatus = STATUS_SEQUENCE[i];
        const offsetMin = (tOffsets as Record<string, number>)[nextStatus] || 0;
        const eventAt = new Date(order.placedAt.getTime() + (offsetMin / env.SIM_SPEED) * 60000);
        const actualAt = eventAt > now ? now : eventAt;

        await tx.execute(sql`
          UPDATE orders SET status = ${nextStatus}
          WHERE id = ${orderId} AND status <> 'CANCELLED'
        `);

        await tx.execute(sql`
          INSERT INTO order_events (id, order_id, status, at)
          VALUES (${crypto.randomUUID()}, ${orderId}, ${nextStatus}, ${actualAt})
          ON CONFLICT (order_id, status) DO NOTHING
        `);
      }
    }

    const finalRes = await tx.execute(sql`SELECT status FROM orders WHERE id = ${orderId} AND user_id = ${userId}`);
    const finalRow = finalRes.rows?.[0] || finalRes[0];
    const finalStatus = finalRow?.status || order.status;

    const elapsedMin = ((+now - +order.placedAt) / 60000) * env.SIM_SPEED;
    const remainingMin = Math.max(0, Math.round(order.etaMin - elapsedMin));

    return {
      ...order,
      status: finalStatus,
      etaRemainingMin: finalStatus === 'DELIVERED' || finalStatus === 'CANCELLED' ? 0 : remainingMin,
      simSpeed: env.SIM_SPEED,
    };
  });
}
