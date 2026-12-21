import { db } from '@/db/client';
import { carts, cartItems, dishes, restaurants, users, addresses, orderPreviews } from '@/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { DomainError } from '@/lib/errors';
import { effectiveConstraints, ExtraConstraints } from '@/guardrails/constraints';
import { evaluateDish } from '@/guardrails/index';
import { isRestaurantOpen } from './hours';
import { effectiveRadiusKm } from './catalog';
import { haversineDistanceKm } from './geo';
import { clock } from '@/lib/clock';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';

export async function getOrCreateCart(userId: string) {
  const res = await db.execute(sql`SELECT * FROM carts WHERE user_id = ${userId}`);
  let cart = res.rows?.[0] || res[0];
  if (!cart) {
    const insRes = await db.execute(sql`INSERT INTO carts (user_id) VALUES (${userId}) RETURNING *`);
    cart = insRes.rows?.[0] || insRes[0];
  }
  return {
    id: cart.id,
    userId: cart.user_id || cart.userId,
    restaurantId: cart.restaurant_id || cart.restaurantId,
    version: cart.version,
  };
}

export async function getCartWithItemsService(userId: string) {
  const cart = await getOrCreateCart(userId);
  const items = await db
    .select({
      id: cartItems.id,
      dishId: cartItems.dishId,
      quantity: cartItems.quantity,
      dishName: dishes.name,
      pricePaise: dishes.pricePaise,
      restaurantId: dishes.restaurantId,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));

  let restaurant = null;
  if (cart.restaurantId) {
    const [r] = await db.select().from(restaurants).where(eq(restaurants.id, cart.restaurantId));
    restaurant = r;
  }

  const subtotalPaise = items.reduce((sum: number, item: { pricePaise: number; quantity: number }) => sum + item.pricePaise * item.quantity, 0);

  return {
    cartId: cart.id,
    restaurant,
    items,
    subtotalPaise,
    version: cart.version,
  };
}

export async function addToCartService(
  userId: string,
  dishId: string,
  quantity: number,
  mode: 'add' | 'set' = 'add',
  replaceCart: boolean = false,
  extraConstraints?: ExtraConstraints
) {
  const dishRes = await db.execute(sql`SELECT * FROM dishes WHERE id = ${dishId}`);
  const dish = dishRes.rows?.[0] || dishRes[0];
  if (!dish) {
    throw new DomainError('DISH_UNAVAILABLE', 'Dish does not exist.');
  }
  const isAvail = dish.is_available ?? dish.isAvailable ?? true;
  if (isAvail === false || isAvail === 0 || isAvail === 'false' || isAvail === 'f') {
    throw new DomainError('DISH_UNAVAILABLE', 'Dish is not available.');
  }

  const restId = dish.restaurant_id || dish.restaurantId;
  const restRes = await db.execute(sql`SELECT * FROM restaurants WHERE id = ${restId}`);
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

  const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE user_id = ${userId} AND is_default = true LIMIT 1`);
  const userAddress = addrRes.rows?.[0] || addrRes[0];

  if (userAddress) {
    const distanceKm = haversineDistanceKm(restaurant.lat, restaurant.lng, userAddress.lat, userAddress.lng);
    const radius = effectiveRadiusKm(restaurant, { isEval: user.isEval });
    if (distanceKm > radius) {
      throw new DomainError('OUT_OF_DELIVERY_RANGE', 'Restaurant is out of delivery range for your address.');
    }
  }

  const constraints = effectiveConstraints(user, extraConstraints);
  const violations = evaluateDish(dish, restaurant, constraints, clock.now());
  if (violations.length > 0) {
    const primary = violations[0];
    throw new DomainError(primary.code, `Dish violates safety check: ${primary.code}`);
  }

  const cart = await getOrCreateCart(userId);

  const cartRestId = cart.restaurantId;
  const dishRestId = dish.restaurantId || (dish as any).restaurant_id;

  if (cartRestId && cartRestId !== dishRestId) {
    if (replaceCart) {
      await clearCartService(userId);
    } else {
      throw new DomainError(
        'CART_RESTAURANT_CONFLICT',
        'Cart contains items from another restaurant. Clear cart or set replace_cart: true to replace.'
      );
    }
  }

  if (!cartRestId) {
    await db.execute(sql`UPDATE carts SET restaurant_id = ${dishRestId}, updated_at = NOW() WHERE id = ${cart.id}`);
  }

  const itemRes = await db.execute(sql`SELECT * FROM cart_items WHERE cart_id = ${cart.id} AND dish_id = ${dishId}`);
  const existingItem = itemRes.rows?.[0] || itemRes[0];

  if (existingItem) {
    const existingId = existingItem.id;
    const existingQty = existingItem.quantity;
    const newQty = mode === 'set' ? quantity : existingQty + quantity;
    if (newQty <= 0) {
      await db.execute(sql`DELETE FROM cart_items WHERE id = ${existingId}`);
    } else {
      await db.execute(sql`UPDATE cart_items SET quantity = ${newQty} WHERE id = ${existingId}`);
    }
  } else {
    if (quantity > 0) {
      await db.execute(sql`INSERT INTO cart_items (id, cart_id, dish_id, quantity) VALUES (${crypto.randomUUID()}, ${cart.id}, ${dishId}, ${quantity})`);
    }
  }

  await db.execute(sql`UPDATE carts SET version = version + 1, updated_at = NOW() WHERE id = ${cart.id}`);

  await db
    .update(orderPreviews)
    .set({ voidedAt: clock.now(), voidReason: 'CART_MUTATED' })
    .where(and(eq(orderPreviews.userId, userId), isNull(orderPreviews.consumedAt), isNull(orderPreviews.voidedAt)));

  return await getCartWithItemsService(userId);
}

export async function clearCartService(userId: string) {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (cart) {
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await db.update(carts).set({ restaurantId: null, version: sql`version + 1`, updatedAt: clock.now() }).where(eq(carts.id, cart.id));
  }
  return { success: true };
}
