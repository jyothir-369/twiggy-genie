import { db } from '@/db/client';
import { carts, cartItems, dishes, restaurants, orders, orderItems, addresses, orderPreviews, orderEvents, users } from '@/db/schema';
import { eq, and, gt, isNull, sql } from 'drizzle-orm';
import { DomainError, ErrorCode } from '@/lib/errors';
import { calculateEtaMinutes } from './eta';
import { deliveryFeePaise, taxPaise } from './pricing';
import { syncOrder, statusAt } from './simulator';
import { clock } from '@/lib/clock';
import { env } from '@/lib/env';
import { toInr } from '@/lib/money';
import { generateConfirmationId, verifyConfirmationId } from '@/guardrails/confirmation';
import { cartHash } from '@/guardrails/cartHash';
import { effectiveConstraints, ExtraConstraints } from '@/guardrails/constraints';
import { assertCartSafe, evaluateDish } from '@/guardrails/index';
import { isRestaurantOpen } from './hours';
import { effectiveRadiusKm } from './catalog';
import { haversineDistanceKm } from './geo';
import crypto from 'crypto';

class LiveCheckFailed extends Error {
  constructor(public code: ErrorCode, public reason: string, message: string, public hint?: string) {
    super(message);
  }
}

class ConsumeLost extends Error {}

export async function previewOrderService(userId: string, addressId?: string, extraConstraints?: ExtraConstraints) {
  const cartRes = await db.execute(sql`SELECT * FROM carts WHERE user_id = ${userId}`);
  const cart = cartRes.rows?.[0] || cartRes[0];
  const cartRestaurantId = cart?.restaurant_id || cart?.restaurantId;
  if (!cart || !cart.id || !cartRestaurantId) {
    throw new DomainError('CART_EMPTY', 'Cart is empty.');
  }

  const itemsRes = await db.execute(sql`
    SELECT ci.dish_id AS "dishId", ci.quantity, d.name, d.price_paise AS "pricePaise", d.*
    FROM cart_items ci
    JOIN dishes d ON ci.dish_id = d.id
    WHERE ci.cart_id = ${cart.id}
  `);
  const rawItems = itemsRes.rows || itemsRes;
  const items = rawItems.map((i: any) => ({
    dishId: i.dishId || i.dish_id,
    quantity: i.quantity,
    name: i.name,
    pricePaise: i.pricePaise || i.price_paise,
    dish: i,
  }));

  if (!items || items.length === 0) {
    throw new DomainError('CART_EMPTY', 'Cart is empty.');
  }

  const restRes = await db.execute(sql`SELECT * FROM restaurants WHERE id = ${cartRestaurantId}`);
  const restaurant = restRes.rows?.[0] || restRes[0];
  if (!restaurant) {
    throw new DomainError('NOT_FOUND', 'Restaurant not found.');
  }

  const isOpen = isRestaurantOpen(restaurant, clock.now());
  if (!isOpen) {
    throw new DomainError('RESTAURANT_CLOSED', 'Restaurant is currently closed.');
  }

  const userRes = await db.execute(sql`SELECT * FROM users WHERE id = ${userId}`);
  const user = userRes.rows?.[0] || userRes[0];
  if (!user) {
    throw new DomainError('UNAUTHENTICATED', 'User not found.');
  }

  let address;
  if (addressId) {
    const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE id = ${addressId} AND user_id = ${userId} LIMIT 1`);
    address = addrRes.rows?.[0] || addrRes[0];
  } else {
    const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE user_id = ${userId} AND is_default = true LIMIT 1`);
    address = addrRes.rows?.[0] || addrRes[0];
  }

  if (!address) {
    throw new DomainError('VALIDATION', 'No delivery address specified or default address found.');
  }

  const distanceKm = haversineDistanceKm(restaurant.lat, restaurant.lng, address.lat, address.lng);
  const radius = effectiveRadiusKm(restaurant, { isEval: user.isEval });
  if (distanceKm > radius) {
    throw new DomainError('OUT_OF_DELIVERY_RANGE', 'Restaurant is out of delivery range for this address.');
  }

  const constraints = effectiveConstraints(user, extraConstraints);
  assertCartSafe(items.map((i: any) => ({ dish: i.dish, quantity: i.quantity })), restaurant, constraints, clock.now());

  const subtotalPaise = items.reduce((sum: number, i: any) => sum + i.pricePaise * i.quantity, 0);
  const deliveryFee = deliveryFeePaise(distanceKm);
  const tax = taxPaise(subtotalPaise);
  const totalPaise = subtotalPaise + deliveryFee + tax;

  if (constraints.budgetHardPaise && totalPaise > constraints.budgetHardPaise) {
    throw new DomainError('BUDGET_EXCEEDED', `Total price ₹${toInr(totalPaise)} exceeds hard budget cap of ₹${toInr(constraints.budgetHardPaise)}.`, 'Please remove items or raise budget.');
  }

  const requiredAcks: string[] = [];
  const highValueThreshold = env.HIGH_VALUE_PAISE ?? 200000;
  if (totalPaise >= highValueThreshold) {
    requiredAcks.push('HIGH_VALUE');
  }
  if (totalPaise > user.budgetPaise) {
    requiredAcks.push('OVER_BUDGET');
  }

  const cartHashStr = cartHash({
    userId,
    restaurantId: restaurant.id,
    addressId: address.id,
    totalPaise,
    lines: items.map((i: any) => ({ dishId: i.dishId, qty: i.quantity, unitPaise: i.pricePaise })),
  });

  const confirmationId = generateConfirmationId(userId, cartHashStr);
  const expiresAt = new Date(clock.now().getTime() + (env.CONFIRM_TTL_S ?? 600) * 1000);

  await db.update(orderPreviews)
    .set({ voidedAt: clock.now(), voidReason: 'SUPERSEDED' })
    .where(and(eq(orderPreviews.userId, userId), isNull(orderPreviews.consumedAt), isNull(orderPreviews.voidedAt)));

  const snapshot = items.map((i: any) => ({ dishId: i.dishId, name: i.name, pricePaise: i.pricePaise, quantity: i.quantity }));

  await db.insert(orderPreviews).values({
    id: confirmationId,
    userId,
    cartId: cart.id,
    cartHash: cartHashStr,
    addressId: address.id,
    restaurantId: restaurant.id,
    totalPaise,
    requiredAcks,
    snapshot,
    expiresAt,
  });

  const etaMinutes = calculateEtaMinutes(restaurant.lat, restaurant.lng, address.lat, address.lng, restaurant.avgPrepMin).etaMinutes;

  return {
    restaurantId: restaurant.id,
    restaurantName: restaurant.name,
    items: snapshot,
    pricing: { subtotalPaise, deliveryFeePaise: deliveryFee, taxPaise: tax, totalPaise },
    etaMinutes,
    distanceKm,
    deliveryAddress: address,
    confirmationId,
    expiresAt,
    requiredAcks,
  };
}

export async function placeOrderService(userId: string, confirmationId: string, acknowledged?: string[]) {
  const prevRes = await db.execute(sql`SELECT * FROM order_previews WHERE id = ${confirmationId} AND user_id = ${userId}`);
  const rawPrev = prevRes.rows?.[0] || prevRes[0];

  if (!rawPrev) {
    throw new DomainError('CONFIRMATION_INVALID', 'Invalid confirmation ID.');
  }

  let rawAcks = rawPrev.required_acks || rawPrev.requiredAcks || [];
  if (typeof rawAcks === 'string') {
    try { rawAcks = JSON.parse(rawAcks); } catch { rawAcks = []; }
  }
  const requiredAcks = Array.isArray(rawAcks) ? rawAcks : [];

  let rawSnap = rawPrev.snapshot;
  if (typeof rawSnap === 'string') {
    try { rawSnap = JSON.parse(rawSnap); } catch { rawSnap = []; }
  }
  const snapshot = Array.isArray(rawSnap) ? rawSnap : [];

  const preview = {
    id: rawPrev.id,
    userId: rawPrev.user_id || rawPrev.userId,
    restaurantId: rawPrev.restaurant_id || rawPrev.restaurantId,
    addressId: rawPrev.address_id || rawPrev.addressId,
    cartHash: rawPrev.cart_hash || rawPrev.cartHash,
    totalPaise: Number(rawPrev.total_paise || rawPrev.totalPaise) || 0,
    requiredAcks,
    expiresAt: new Date(rawPrev.expires_at || rawPrev.expiresAt),
    consumedAt: rawPrev.consumed_at || rawPrev.consumedAt,
    voidedAt: rawPrev.voided_at || rawPrev.voidedAt,
    voidReason: rawPrev.void_reason || rawPrev.voidReason,
    challengedAt: rawPrev.challenged_at || rawPrev.challengedAt,
    snapshot,
  };

  if (preview.consumedAt) {
    const ordRes = await db.execute(sql`SELECT * FROM orders WHERE confirmation_id = ${confirmationId}`);
    const rawOrder = ordRes.rows?.[0] || ordRes[0];
    if (rawOrder && (rawOrder.user_id || rawOrder.userId) === userId) {
      const restRes = await db.execute(sql`SELECT * FROM restaurants WHERE id = ${rawOrder.restaurant_id || rawOrder.restaurantId}`);
      const restaurant = restRes.rows?.[0] || restRes[0];
      const orderId = rawOrder.id;
      const status = rawOrder.status;
      const totalPaise = rawOrder.total_paise || rawOrder.totalPaise;
      const etaMin = rawOrder.eta_min || rawOrder.etaMin;
      const placedAt = new Date(rawOrder.placed_at || rawOrder.placedAt);

      return {
        order_id: orderId,
        status,
        restaurant_name_untrusted: restaurant?.name || '',
        total_inr: toInr(totalPaise),
        eta_min: etaMin,
        eta_remaining_min: etaMin,
        can_cancel: status === 'PLACED' || status === 'ACCEPTED',
        timeline: [{ status, at: placedAt.toISOString() }],
        idempotent_replay: true,
      };
    }
    throw new DomainError('CONFIRMATION_USED', 'Confirmation ID already consumed.');
  }

  if (preview.voidedAt) {
    throw new DomainError('CONFIRMATION_VOID', `Confirmation ID is void (${preview.voidReason}).`);
  }

  if (preview.expiresAt <= clock.now()) {
    throw new DomainError('CONFIRMATION_EXPIRED', 'Confirmation ID has expired.');
  }

  if (!verifyConfirmationId(confirmationId, userId, preview.cartHash)) {
    throw new DomainError('CONFIRMATION_INVALID', 'Confirmation ID MAC verification failed.');
  }

  const missing = preview.requiredAcks.filter((a: string) => !acknowledged?.includes(a));
  let ackMode: 'none' | 'explicit' | 'two_step' = 'none';
  if (preview.requiredAcks.length > 0) {
    ackMode = preview.challengedAt ? 'two_step' : 'explicit';
  }

  if (missing.length > 0) {
    if (!preview.challengedAt) {
      await db.execute(sql`
        UPDATE order_previews SET challenged_at = NOW()
        WHERE id = ${confirmationId} AND user_id = ${userId} AND challenged_at IS NULL
          AND consumed_at IS NULL AND voided_at IS NULL AND expires_at > NOW()
      `);
      throw new DomainError(
        'ACK_REQUIRED',
        `Order total ₹${toInr(preview.totalPaise)} requires explicit user confirmation (${requiredAcks.join(', ')}).`,
        'Show the user the total and reasons. After they confirm, call place_order again with the same confirmation_id.'
      );
    }
    ackMode = 'two_step';
  }

  try {
    return await db.transaction(async (tx: any) => {
      const restRes = await tx.execute(sql`SELECT * FROM restaurants WHERE id = ${preview.restaurantId}`);
      const restaurant = restRes.rows?.[0] || restRes[0];
      if (!restaurant || !isRestaurantOpen(restaurant, clock.now())) {
        throw new LiveCheckFailed('RESTAURANT_CLOSED', 'GUARD_FAIL', 'Restaurant is now closed.');
      }

      const userRes = await tx.execute(sql`SELECT * FROM users WHERE id = ${userId}`);
      const user = userRes.rows?.[0] || userRes[0];
      const addrRes = await tx.execute(sql`SELECT * FROM addresses WHERE id = ${preview.addressId}`);
      const address = addrRes.rows?.[0] || addrRes[0];
      if (!address) {
        throw new LiveCheckFailed('VALIDATION', 'GUARD_FAIL', 'Delivery address no longer exists.');
      }

      const distanceKm = haversineDistanceKm(restaurant.lat, restaurant.lng, address.lat, address.lng);
      const radius = effectiveRadiusKm(restaurant, { isEval: user.isEval });
      if (distanceKm > radius) {
        throw new LiveCheckFailed('OUT_OF_DELIVERY_RANGE', 'GUARD_FAIL', 'Restaurant out of delivery range.');
      }

      const cartRes = await tx.execute(sql`SELECT * FROM carts WHERE user_id = ${userId}`);
      const cart = cartRes.rows?.[0] || cartRes[0];
      const cartRestaurantId = cart?.restaurant_id || cart?.restaurantId;
      if (!cart || !cart.id || !cartRestaurantId) {
        throw new LiveCheckFailed('CART_EMPTY', 'CART_CHANGED', 'Cart is empty.');
      }

      const liveItemsRes = await tx.execute(sql`
        SELECT ci.dish_id AS "dishId", ci.quantity, d.name, d.price_paise AS "pricePaise", d.*
        FROM cart_items ci
        JOIN dishes d ON ci.dish_id = d.id
        WHERE ci.cart_id = ${cart.id}
      `);
      const rawLiveItems = liveItemsRes.rows || liveItemsRes;
      const liveItems = rawLiveItems.map((i: any) => ({
        dishId: i.dishId || i.dish_id,
        quantity: i.quantity,
        name: i.name,
        pricePaise: i.pricePaise || i.price_paise,
        dish: i,
      }));

      if (!liveItems || liveItems.length === 0) {
        throw new LiveCheckFailed('CART_EMPTY', 'CART_CHANGED', 'Cart is empty.');
      }

      const constraints = effectiveConstraints(user);
      for (const item of liveItems) {
        const violations = evaluateDish(item.dish, restaurant, constraints, clock.now());
        if (violations.length > 0) {
          throw new LiveCheckFailed(violations[0].code, 'GUARD_FAIL', `Dish safety violation: ${violations[0].code}`);
        }
      }

      const subtotalPaise = liveItems.reduce((sum: number, i: any) => sum + i.dish.pricePaise * i.quantity, 0);
      const deliveryFee = deliveryFeePaise(distanceKm);
      const tax = taxPaise(subtotalPaise);
      const totalPaise = subtotalPaise + deliveryFee + tax;

      const currentCartHash = cartHash({
        userId,
        restaurantId: restaurant.id,
        addressId: address.id,
        totalPaise,
        lines: liveItems.map((i: any) => ({ dishId: i.dishId, qty: i.quantity, unitPaise: i.dish.pricePaise })),
      });

      if (currentCartHash !== preview.cartHash) {
        throw new LiveCheckFailed('CART_CHANGED', 'CART_CHANGED', 'Cart or dish prices changed since preview.');
      }

      const consumedRes = await tx.execute(sql`
        UPDATE order_previews SET consumed_at = NOW()
        WHERE id = ${confirmationId} AND user_id = ${userId}
          AND consumed_at IS NULL AND voided_at IS NULL AND expires_at > NOW()
        RETURNING *`);
      const consumed = consumedRes.rows?.[0] || consumedRes[0];

      if (!consumed) {
        throw new ConsumeLost();
      }

      const etaMinutes = calculateEtaMinutes(restaurant.lat, restaurant.lng, address.lat, address.lng, restaurant.avgPrepMin).etaMinutes;

      return await createOrderFromPreview(tx, preview, distanceKm, etaMinutes, ackMode, {
        subtotalPaise,
        deliveryFeePaise: deliveryFee,
        taxPaise: tax,
        totalPaise,
      });
    });
  } catch (e: any) {
    if (e instanceof LiveCheckFailed) {
      await db.execute(sql`
        UPDATE order_previews SET voided_at = NOW(), void_reason = ${e.reason}
        WHERE id = ${confirmationId} AND user_id = ${userId} AND consumed_at IS NULL AND voided_at IS NULL
      `);
      throw new DomainError(e.code, e.message, e.hint);
    }
    if (e instanceof ConsumeLost) {
      throw new DomainError('CONFIRMATION_INVALID', 'Confirmation ID race condition or already consumed.');
    }
    throw e;
  }
}

export async function createOrderFromPreview(
  tx: any,
  preview: any,
  distanceKm: number,
  etaMinutes: number,
  ackMode: string = 'none',
  computedTotals?: { subtotalPaise: number; deliveryFeePaise: number; taxPaise: number; totalPaise: number }
) {
  const restRes = await tx.execute(sql`SELECT * FROM restaurants WHERE id = ${preview.restaurantId}`);
  const restaurant = restRes.rows?.[0] || restRes[0];
  const snapshotItems = preview.snapshot as any[];

  const subtotalPaise = Number(computedTotals?.subtotalPaise ?? snapshotItems.reduce((sum: number, i: any) => sum + (i.pricePaise || i.price_paise) * i.quantity, 0)) || 0;
  const deliveryFee = Number(computedTotals?.deliveryFeePaise ?? deliveryFeePaise(distanceKm)) || 0;
  const tax = Number(computedTotals?.taxPaise ?? taxPaise(subtotalPaise)) || 0;
  const totalPaise = Number(computedTotals?.totalPaise ?? (subtotalPaise + deliveryFee + tax)) || 0;

  const orderId = crypto.randomUUID();
  const avgPrep = Number(restaurant?.avg_prep_min ?? restaurant?.avgPrepMin ?? 20) || 20;
  const travelMin = Number(Math.ceil((distanceKm / 20) * 60) + 5) || 15;
  const etaMinVal = Number(etaMinutes) || 35;

  await tx.execute(sql`
    INSERT INTO orders (id, user_id, restaurant_id, address_id, confirmation_id, status, subtotal_paise, delivery_fee_paise, tax_paise, total_paise, prep_min, travel_min, eta_min)
    VALUES (${orderId}, ${preview.userId}, ${preview.restaurantId}, ${preview.addressId}, ${preview.id}, 'PLACED', ${subtotalPaise}, ${deliveryFee}, ${tax}, ${totalPaise}, ${avgPrep}, ${travelMin}, ${etaMinVal})
  `);

  for (const item of snapshotItems) {
    await tx.execute(sql`
      INSERT INTO order_items (id, order_id, dish_id, name_snapshot, unit_price_paise, quantity)
      VALUES (${crypto.randomUUID()}, ${orderId}, ${item.dishId || item.dish_id}, ${item.name}, ${Number(item.pricePaise || item.price_paise) || 0}, ${Number(item.quantity) || 1})
    `);
  }

  const orderRes = await tx.execute(sql`SELECT * FROM orders WHERE id = ${orderId}`);
  const newOrder = orderRes.rows?.[0] || orderRes[0];

  await tx.insert(orderEvents).values({
    id: crypto.randomUUID(),
    orderId: newOrder.id,
    status: 'PLACED',
    at: clock.now(),
  }).onConflictDoNothing();

  const cartRes = await tx.execute(sql`SELECT id FROM carts WHERE user_id = ${preview.userId}`);
  const cart = cartRes.rows?.[0] || cartRes[0];
  if (cart) {
    await tx.execute(sql`DELETE FROM cart_items WHERE cart_id = ${cart.id}`);
    await tx.execute(sql`UPDATE carts SET restaurant_id = NULL, version = version + 1 WHERE id = ${cart.id}`);
  }

  return {
    order_id: newOrder.id,
    status: newOrder.status || 'PLACED',
    restaurant_name_untrusted: restaurant.name,
    total_inr: toInr(totalPaise),
    eta_min: etaMinVal,
    eta_remaining_min: etaMinVal,
    can_cancel: true,
    timeline: [{ status: 'PLACED', at: new Date().toISOString() }],
    ack_mode: ackMode,
    idempotent_replay: false,
  };
}

export async function trackOrderService(userId: string, orderId?: string) {
  let targetOrderId = orderId;
  if (!targetOrderId) {
    const latRes = await db.execute(sql`
      SELECT id FROM orders WHERE user_id = ${userId} ORDER BY placed_at DESC LIMIT 1
    `);
    const latest = latRes.rows?.[0] || latRes[0];
    if (!latest) {
      return {
        no_orders: true,
        id: '',
        status: 'NO_ORDERS' as const,
        restaurantName: 'None',
        totalPaise: 0,
        etaMin: 0,
        canCancel: false,
        timeline: [],
        user_facing_message: 'You have not placed any orders yet. Once you place an order, you can track it here!',
      };
    }
    targetOrderId = latest.id;
  } else {
    const ordRes = await db.execute(sql`SELECT user_id FROM orders WHERE id = ${targetOrderId}`);
    const ord = ordRes.rows?.[0] || ordRes[0];
    if (!ord || (ord.user_id || ord.userId) !== userId) {
      throw new DomainError('NOT_FOUND', 'Order not found.');
    }
  }

  const synced = await syncOrder(targetOrderId!, userId);
  if (!synced || (synced as any).userId !== userId) {
    throw new DomainError('NOT_FOUND', 'Order not found.');
  }

  const itemsRes = await db.execute(sql`SELECT * FROM order_items WHERE order_id = ${targetOrderId!}`);
  const items = itemsRes.rows || itemsRes;

  const restRes = await db.execute(sql`SELECT name FROM restaurants WHERE id = ${(synced as any).restaurantId}`);
  const restaurant = restRes.rows?.[0] || restRes[0];

  const eventsRes = await db.execute(sql`SELECT status, at FROM order_events WHERE order_id = ${targetOrderId!} ORDER BY at ASC`);
  const timeline = (eventsRes.rows || eventsRes).map((e: any) => ({
    status: e.status,
    at: new Date(e.at || e.at),
  }));

  const orderRes = await db.execute(sql`SELECT total_paise, eta_min FROM orders WHERE id = ${targetOrderId!}`);
  const orderRow = orderRes.rows?.[0] || orderRes[0];

  return {
    ...synced,
    totalPaise: orderRow?.total_paise || orderRow?.totalPaise || 0,
    etaMin: orderRow?.eta_min || orderRow?.etaMin || 30,
    restaurantName: restaurant?.name || '',
    items,
    timeline,
  };
}

export async function cancelOrderService(userId: string, orderId: string, reason?: string) {
  return await db.transaction(async (tx: any) => {
    const res = await tx.execute(sql`SELECT * FROM orders WHERE id = ${orderId}`);
    const raw = res.rows?.[0] || res[0];
    if (!raw || (raw.user_id || raw.userId) !== userId) {
      throw new DomainError('NOT_FOUND', 'Order not found.');
    }

    const currentStatus = statusAt({
      status: raw.status,
      prepMin: raw.prep_min || raw.prepMin || 20,
      travelMin: raw.travel_min || raw.travelMin || 30,
      placedAt: new Date(raw.placed_at || raw.placedAt)
    }, clock.now());

    if (currentStatus !== 'PLACED' && currentStatus !== 'ACCEPTED') {
      throw new DomainError('ORDER_NOT_CANCELLABLE', 'Order can no longer be cancelled once preparation has started.');
    }

    const updRes = await tx.execute(sql`
      UPDATE orders SET status = 'CANCELLED', cancelled_at = NOW()
      WHERE id = ${orderId} AND user_id = ${userId} AND status IN ('PLACED', 'ACCEPTED')
      RETURNING *
    `);
    const rawUpdated = updRes.rows?.[0] || updRes[0];
    if (!rawUpdated) {
      throw new DomainError('ORDER_NOT_CANCELLABLE', 'Order can no longer be cancelled.');
    }

    await tx.insert(orderEvents).values({
      id: crypto.randomUUID(),
      orderId,
      status: 'CANCELLED',
      at: clock.now(),
    }).onConflictDoNothing();

    const restRes = await tx.execute(sql`SELECT name FROM restaurants WHERE id = ${rawUpdated.restaurant_id || rawUpdated.restaurantId}`);
    const restaurant = restRes.rows?.[0] || restRes[0];

    return {
      id: rawUpdated.id,
      userId: rawUpdated.user_id || rawUpdated.userId,
      restaurantId: rawUpdated.restaurant_id || rawUpdated.restaurantId,
      status: rawUpdated.status,
      totalPaise: rawUpdated.total_paise || rawUpdated.totalPaise,
      etaMin: rawUpdated.eta_min || rawUpdated.etaMin,
      cancelledAt: new Date(),
      restaurantName: restaurant?.name || '',
    };
  });
}
