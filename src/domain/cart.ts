import { db } from '@/db/client';
import { carts, cartItems, dishes, restaurants, users, addresses, orderPreviews } from '@/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { DomainError } from '@/lib/errors';
import { effectiveConstraints, ExtraConstraints } from '@/guardrails/constraints';
import { evaluateDish } from '@/guardrails/index';
import { isRestaurantOpen } from './hours';
import { effectiveRadiusKm } from './catalog';
import { haversineDistanceKm } from './geo';
import { deliveryFeePaise, taxPaise } from './pricing';
import { clock } from '@/lib/clock';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';

export async function getOrCreateCart(userId: string) {
  const res = await db.execute(sql`SELECT * FROM carts WHERE user_id = ${userId}`);
  let cart = res.rows?.[0] || res[0];
  if (!cart) {
    try {
      const insRes = await db.execute(sql`INSERT INTO carts (id, user_id) VALUES (${crypto.randomUUID()}, ${userId}) RETURNING *`);
      cart = insRes.rows?.[0] || insRes[0];
    } catch {
      const retryRes = await db.execute(sql`SELECT * FROM carts WHERE user_id = ${userId}`);
      cart = retryRes.rows?.[0] || retryRes[0];
    }
  }
  return {
    id: cart.id,
    userId: cart.userId || cart.user_id,
    restaurantId: cart.restaurantId || cart.restaurant_id,
    version: cart.version,
  };
}

export async function getOrCreateCartTx(tx: any, userId: string) {
  const res = await tx.execute(sql`SELECT * FROM carts WHERE user_id = ${userId} FOR UPDATE`);
  let cart = res.rows?.[0] || res[0];
  if (!cart) {
    try {
      const insRes = await tx.execute(sql`
        INSERT INTO carts (id, user_id, version, updated_at)
        VALUES (${crypto.randomUUID()}, ${userId}, 0, NOW())
        ON CONFLICT (user_id) DO UPDATE SET updated_at = NOW()
        RETURNING *
      `);
      cart = insRes.rows?.[0] || insRes[0];
    } catch {
      const retryRes = await tx.execute(sql`SELECT * FROM carts WHERE user_id = ${userId}`);
      cart = retryRes.rows?.[0] || retryRes[0];
    }
  }
  return {
    id: cart.id,
    userId: cart.userId || cart.user_id,
    restaurantId: cart.restaurantId || cart.restaurant_id,
    version: cart.version,
  };
}

export async function getCartWithItemsService(userId: string) {
  return await getCartWithItemsServiceInternal(db, userId);
}

async function getCartWithItemsServiceInternal(tx: any, userId: string) {
  const cartRes = await tx.execute(sql`SELECT * FROM carts WHERE user_id = ${userId}`);
  const cart = cartRes.rows?.[0] || cartRes[0];
  if (!cart) {
    return { cartId: null, restaurant: null, items: [], subtotalPaise: 0, deliveryFeePaise: 0, taxPaise: 0, totalPaise: 0, distanceKm: 0, version: 0 };
  }

  const cartId = cart.id;
  const itemsRes = await tx.execute(sql`
    SELECT ci.id, ci.dish_id AS "dishId", ci.quantity, d.name AS "dishName", d.price_paise AS "pricePaise", d.restaurant_id AS "restaurantId"
    FROM cart_items ci
    JOIN dishes d ON ci.dish_id = d.id
    WHERE ci.cart_id = ${cartId}
  `);
  const rawItems = itemsRes.rows || itemsRes;

  const items = rawItems.map((i: any) => ({
    id: i.id,
    dishId: i.dishId || i.dish_id,
    quantity: Number(i.quantity) || 1,
    dishName: i.dishName || i.dish_name || i.name,
    pricePaise: Number(i.pricePaise || i.price_paise) || 0,
    restaurantId: i.restaurantId || i.restaurant_id,
  }));

  let restaurant = null;
  const restId = cart.restaurantId || cart.restaurant_id;
  if (restId) {
    const restRes = await tx.execute(sql`SELECT * FROM restaurants WHERE id = ${restId}`);
    restaurant = restRes.rows?.[0] || restRes[0] || null;
  }

  const subtotalPaise = items.reduce((sum: number, item: { pricePaise: number; quantity: number }) => sum + item.pricePaise * item.quantity, 0);

  let distanceKm = 0;
  let deliveryFeePaiseVal = 0;
  let taxPaiseVal = taxPaise(subtotalPaise);
  if (restaurant && userId) {
    const addrRes = await tx.execute(sql`SELECT * FROM addresses WHERE user_id = ${userId} AND is_default = true LIMIT 1`);
    const addr = addrRes.rows?.[0] || addrRes[0];
    if (addr) {
      distanceKm = haversineDistanceKm(restaurant.lat, restaurant.lng, addr.lat, addr.lng);
      deliveryFeePaiseVal = deliveryFeePaise(distanceKm);
    }
  }
  const totalPaise = subtotalPaise + deliveryFeePaiseVal + taxPaiseVal;

  return {
    cartId: cart.id,
    restaurant,
    items,
    subtotalPaise,
    deliveryFeePaise: deliveryFeePaiseVal,
    taxPaise: taxPaiseVal,
    totalPaise,
    distanceKm,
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
  if (typeof quantity !== 'number' || isNaN(quantity) || !Number.isInteger(quantity)) {
    throw new DomainError('VALIDATION', 'Quantity must be an integer.');
  }
  if (quantity < 0 || (quantity === 0 && mode !== 'set')) {
    throw new DomainError('VALIDATION', 'Quantity must be positive (between 1 and 10).');
  }
  if (quantity > 10 && mode === 'set') {
    throw new DomainError('VALIDATION', 'Quantity cannot exceed maximum database limit of 10.');
  }

  const dishRes = await db.execute(sql`SELECT * FROM dishes WHERE id = ${dishId}`);
  const dish = dishRes.rows?.[0] || dishRes[0];
  if (!dish) {
    throw new DomainError('DISH_UNAVAILABLE', 'Dish does not exist.');
  }
  const isAvail = dish.is_available ?? dish.isAvailable ?? true;
  if (isAvail === false || isAvail === 0 || isAvail === 'false' || isAvail === 'f') {
    throw new DomainError('DISH_UNAVAILABLE', 'Dish is not available.');
  }

  const restId = dish.restaurantId || dish.restaurant_id;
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

  const dishRestId = dish.restaurantId || dish.restaurant_id;
  const now = clock.now();

  return await db.transaction(async (tx: any) => {
    const cart = await getOrCreateCartTx(tx, userId);
    const cartId = cart.id;
    let cartRestId = cart.restaurantId;

    if (cartRestId && cartRestId !== dishRestId) {
      if (replaceCart) {
        await tx.execute(sql`DELETE FROM cart_items WHERE cart_id = ${cartId}`);
        await tx.execute(sql`UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ${now} WHERE id = ${cartId}`);
        cartRestId = null;
      } else {
        throw new DomainError(
          'CART_RESTAURANT_CONFLICT',
          'Cart contains items from another restaurant. Clear cart or set replace_cart: true to replace.'
        );
      }
    }

    // Check existing cumulative quantity for this dish in cart
    const existingRes = await tx.execute(sql`SELECT quantity FROM cart_items WHERE cart_id = ${cartId} AND dish_id = ${dishId}`);
    const existingRow = existingRes.rows?.[0] || existingRes[0];
    const existingQty = existingRow ? Number(existingRow.quantity) : 0;
    const targetQty = mode === 'set' ? quantity : existingQty + quantity;

    if (targetQty > 10) {
      throw new DomainError('VALIDATION', 'Cumulative quantity cannot exceed maximum database limit of 10.');
    }
    if (targetQty < 0) {
      throw new DomainError('VALIDATION', 'Quantity cannot be negative.');
    }
    if (targetQty === 0 && quantity !== 0 && mode === 'set') {
      // allowed
    } else if (targetQty < 1 && targetQty !== 0) {
      throw new DomainError('VALIDATION', 'Quantity must be at least 1.');
    }

    if (!cartRestId) {
      await tx.execute(sql`UPDATE carts SET restaurant_id = ${dishRestId}, updated_at = ${now} WHERE id = ${cartId}`);
    }

    if (mode === 'set') {
      if (quantity <= 0) {
        await tx.execute(sql`DELETE FROM cart_items WHERE cart_id = ${cartId} AND dish_id = ${dishId}`);
      } else {
        await tx.execute(sql`
          INSERT INTO cart_items (id, cart_id, dish_id, quantity)
          VALUES (${crypto.randomUUID()}, ${cartId}, ${dishId}, ${quantity})
          ON CONFLICT (cart_id, dish_id) DO UPDATE SET quantity = ${quantity}
        `);
      }
    } else {
      if (quantity > 0) {
        await tx.execute(sql`
          INSERT INTO cart_items (id, cart_id, dish_id, quantity)
          VALUES (${crypto.randomUUID()}, ${cartId}, ${dishId}, ${quantity})
          ON CONFLICT (cart_id, dish_id) DO UPDATE SET quantity = cart_items.quantity + ${quantity}
        `);
      }
    }

    // Check if cart is now empty; if so, clear restaurant_id consistently
    const countRes = await tx.execute(sql`SELECT COUNT(*) as cnt FROM cart_items WHERE cart_id = ${cartId}`);
    const count = Number(countRes.rows?.[0]?.cnt || countRes[0]?.cnt || 0);

    if (count === 0) {
      await tx.execute(sql`UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ${now} WHERE id = ${cartId}`);
    } else {
      await tx.execute(sql`UPDATE carts SET version = version + 1, updated_at = ${now} WHERE id = ${cartId}`);
    }

    await tx
      .update(orderPreviews)
      .set({ voidedAt: clock.now(), voidReason: 'CART_MUTATED' })
      .where(and(eq(orderPreviews.userId, userId), isNull(orderPreviews.consumedAt), isNull(orderPreviews.voidedAt)));

    return await getCartWithItemsServiceInternal(tx, userId);
  });
}

export async function clearCartService(userId: string) {
  const now = clock.now();
  return await db.transaction(async (tx: any) => {
    const res = await tx.execute(sql`SELECT * FROM carts WHERE user_id = ${userId} FOR UPDATE`);
    const cart = res.rows?.[0] || res[0];
    if (cart) {
      await tx.execute(sql`DELETE FROM cart_items WHERE cart_id = ${cart.id}`);
      await tx.execute(sql`UPDATE carts SET restaurant_id = NULL, version = version + 1, updated_at = ${now} WHERE id = ${cart.id}`);
      await tx
        .update(orderPreviews)
        .set({ voidedAt: clock.now(), voidReason: 'CART_MUTATED' })
        .where(and(eq(orderPreviews.userId, userId), isNull(orderPreviews.consumedAt), isNull(orderPreviews.voidedAt)));
    }
    return { success: true };
  });
}
