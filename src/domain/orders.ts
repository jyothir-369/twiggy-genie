import { db } from '@/db/client';
import { carts, cartItems, dishes, restaurants, orders, orderItems, addresses, orderPreviews, orderEvents } from '@/db/schema';
import { eq, and, gt, isNull } from 'drizzle-orm';
import { DomainError } from '@/lib/errors';
import { calculateEtaMinutes } from './eta';
import { deliveryFeePaise, taxPaise } from './pricing';
import { syncOrder } from './simulator';
import crypto from 'crypto';
import { env } from '@/lib/env';

export async function previewOrderService(userId: string, addressId?: string) {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (!cart || !cart.restaurantId) {
    throw new DomainError('CART_EMPTY', 'Cart is empty.');
  }

  const items = await db
    .select({
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      name: dishes.name,
      pricePaise: dishes.pricePaise,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  if (items.length === 0) {
    throw new DomainError('CART_EMPTY', 'Cart is empty.');
  }

  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId));

  let address;
  if (addressId) {
    [address] = await db.select().from(addresses).where(and(eq(addresses.id, addressId), eq(addresses.userId, userId)));
  } else {
    [address] = await db.select().from(addresses).where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));
  }

  if (!address) {
    throw new DomainError('VALIDATION', 'No delivery address specified or default address found.');
  }

  const { distanceKm, etaMinutes } = calculateEtaMinutes(restaurant.lat, restaurant.lng, address.lat, address.lng, restaurant.avgPrepMin);
  const subtotalPaise = items.reduce((sum: number, i: { pricePaise: number; quantity: number }) => sum + i.pricePaise * i.quantity, 0);
  const deliveryFee = deliveryFeePaise(distanceKm);
  const tax = taxPaise(subtotalPaise);
  const totalPaise = subtotalPaise + deliveryFee + tax;

  const rand = crypto.randomBytes(16).toString('base64url');
  const cartHash = crypto.createHash('sha256').update(JSON.stringify(items)).digest('hex');
  const mac = crypto.createHmac('sha256', env.CONFIRM_HMAC_SECRET).update(`${rand}|${userId}|${cartHash}`).digest().subarray(0, 16).toString('base64url');
  const confirmationId = `cnf_${rand}.${mac}`;

  const expiresAt = new Date(Date.now() + env.CONFIRM_TTL_S * 1000);

  await db.insert(orderPreviews).values({
    id: confirmationId,
    userId,
    cartId: cart.id,
    cartHash,
    addressId: address.id,
    restaurantId: restaurant.id,
    totalPaise,
    snapshot: items,
    expiresAt,
  });

  return {
    restaurant: restaurant.name,
    items,
    pricing: { subtotalPaise, deliveryFeePaise: deliveryFee, taxPaise: tax, totalPaise },
    etaMinutes,
    distanceKm,
    deliveryAddress: address,
    confirmationId,
    expiresAt,
  };
}

export async function placeOrderService(userId: string, confirmationId: string, addressId?: string) {
  const [preview] = await db
    .select()
    .from(orderPreviews)
    .where(
      and(
        eq(orderPreviews.id, confirmationId),
        eq(orderPreviews.userId, userId),
        isNull(orderPreviews.consumedAt),
        isNull(orderPreviews.voidedAt),
        gt(orderPreviews.expiresAt, new Date())
      )
    );

  if (!preview) {
    throw new DomainError('CONFIRMATION_INVALID', 'Invalid, expired, or already used confirmation ID.');
  }

  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, preview.restaurantId));
  const addressIdToUse = addressId || preview.addressId;
  const [address] = await db.select().from(addresses).where(eq(addresses.id, addressIdToUse));

  const { distanceKm, etaMinutes } = calculateEtaMinutes(restaurant.lat, restaurant.lng, address.lat, address.lng, restaurant.avgPrepMin);
  const subtotalPaise = (preview.snapshot as any[]).reduce((sum: number, i: { pricePaise: number; quantity: number }) => sum + i.pricePaise * i.quantity, 0);
  const deliveryFee = deliveryFeePaise(distanceKm);
  const tax = taxPaise(subtotalPaise);
  const totalPaise = subtotalPaise + deliveryFee + tax;

  const order = await db.transaction(async (tx: any) => {
    await tx.update(orderPreviews).set({ consumedAt: new Date() }).where(eq(orderPreviews.id, confirmationId));

    const [newOrder] = await tx
      .insert(orders)
      .values({
        userId,
        restaurantId: preview.restaurantId,
        addressId: addressIdToUse,
        confirmationId,
        status: 'PLACED',
        subtotalPaise,
        deliveryFeePaise: deliveryFee,
        taxPaise: tax,
        totalPaise,
        prepMin: restaurant.avgPrepMin,
        travelMin: Math.ceil((distanceKm / 20) * 60) + 5,
        etaMin: etaMinutes,
      })
      .returning();

    for (const item of (preview.snapshot as any[])) {
      await tx.insert(orderItems).values({
        orderId: newOrder.id,
        dishId: item.dishId,
        nameSnapshot: item.name,
        unitPricePaise: item.pricePaise,
        quantity: item.quantity,
      });
    }

    await tx.insert(orderEvents).values({
      orderId: newOrder.id,
      status: 'PLACED',
      at: newOrder.placedAt,
    }).onConflictDoNothing();

    await tx.delete(cartItems).where(eq(cartItems.cartId, preview.cartId));
    await tx.update(carts).set({ restaurantId: null }).where(eq(carts.id, preview.cartId));

    return newOrder;
  });

  return {
    orderId: order.id,
    status: order.status,
    totalPaise: order.totalPaise,
    placedAt: order.placedAt,
  };
}

export async function trackOrderService(userId: string, orderId: string) {
  const synced = await syncOrder(orderId);
  if (!synced || (synced as any).userId !== userId) {
    throw new DomainError('NOT_FOUND', 'Order not found.');
  }

  const items = await db.select().from(orderItems).where(eq(orderItems.orderId, orderId));

  return {
    ...synced,
    items,
  };
}

export async function cancelOrderService(userId: string, orderId: string, reason?: string) {
  const synced = await syncOrder(orderId);
  if (!synced || (synced as any).userId !== userId) {
    throw new DomainError('NOT_FOUND', 'Order not found.');
  }

  if (synced.status !== 'PLACED' && synced.status !== 'ACCEPTED') {
    throw new DomainError('ORDER_NOT_CANCELLABLE', 'Order can no longer be cancelled once preparation has started.');
  }

  const [updated] = await db
    .update(orders)
    .set({
      status: 'CANCELLED',
      cancelledAt: new Date(),
    })
    .where(eq(orders.id, orderId))
    .returning();

  await db.insert(orderEvents).values({
    orderId,
    status: 'CANCELLED',
    at: new Date(),
  }).onConflictDoNothing();

  return updated;
}
