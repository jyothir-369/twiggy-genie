import { db } from '@/db/client';
import { carts, cartItems, dishes, restaurants, users, addresses, orderPreviews } from '@/db/schema';
import { eq, and, isNull } from 'drizzle-orm';
import { DomainError } from '@/lib/errors';
import { validateCartItemGuards } from '@/guardrails/constraints';
import { isRestaurantOpen } from './hours';
import { effectiveRadiusKm } from './catalog';
import { haversineDistanceKm } from './geo';
import { sql } from 'drizzle-orm';

export async function getOrCreateCart(userId: string) {
  let [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (!cart) {
    const [newCart] = await db.insert(carts).values({ userId }).returning();
    cart = newCart;
  }
  return cart;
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

export async function addToCartService(userId: string, dishId: string, quantity: number, mode: 'add' | 'set' = 'add', replaceCart: boolean = false) {
  const [dish] = await db.select().from(dishes).where(eq(dishes.id, dishId));
  if (!dish || !dish.isAvailable) {
    throw new DomainError('DISH_UNAVAILABLE', 'Dish is not available or does not exist.');
  }

  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, dish.restaurantId));
  if (!restaurant) {
    throw new DomainError('NOT_FOUND', 'Restaurant not found.');
  }

  // Check if restaurant is open
  const openStatus = isRestaurantOpen(restaurant);
  if (!openStatus) {
    throw new DomainError('RESTAURANT_CLOSED', 'Restaurant is currently closed.');
  }

  const [user] = await db.select().from(users).where(eq(users.id, userId));
  if (!user) {
    throw new DomainError('UNAUTHENTICATED', 'User not found.');
  }

  // Check delivery radius range
  const [userAddress] = await db
    .select()
    .from(addresses)
    .where(and(eq(addresses.userId, userId), eq(addresses.isDefault, true)));

  if (userAddress) {
    const distanceKm = haversineDistanceKm(restaurant.lat, restaurant.lng, userAddress.lat, userAddress.lng);
    const radius = effectiveRadiusKm(restaurant, { isEval: user.isEval });
    if (distanceKm > radius) {
      throw new DomainError('OUT_OF_DELIVERY_RANGE', 'Restaurant is out of delivery range for your address.');
    }
  }

  const cart = await getOrCreateCart(userId);

  // Check restaurant conflict
  if (cart.restaurantId && cart.restaurantId !== dish.restaurantId) {
    if (replaceCart) {
      await clearCartService(userId);
    } else {
      throw new DomainError(
        'CART_RESTAURANT_CONFLICT',
        'Cart contains items from another restaurant. Clear cart or set replace_cart: true to replace.'
      );
    }
  }

  const existingItems = await db
    .select({
      pricePaise: dishes.pricePaise,
      quantity: cartItems.quantity,
    })
    .from(cartItems)
    .innerJoin(dishes, eq(cartItems.dishId, dishes.id))
    .where(eq(cartItems.cartId, cart.id));
  const currentSubtotal = existingItems.reduce((sum: number, item: { pricePaise: number; quantity: number }) => sum + item.pricePaise * item.quantity, 0);

  // Run guardrails (diet, allergen, budget)
  validateCartItemGuards(user, dish, currentSubtotal);

  if (!cart.restaurantId) {
    await db.update(carts).set({ restaurantId: dish.restaurantId, updatedAt: new Date() }).where(eq(carts.id, cart.id));
  }

  const [existingItem] = await db
    .select()
    .from(cartItems)
    .where(and(eq(cartItems.cartId, cart.id), eq(cartItems.dishId, dishId)));

  if (existingItem) {
    const newQty = mode === 'set' ? quantity : existingItem.quantity + quantity;
    if (newQty <= 0) {
      await db.delete(cartItems).where(eq(cartItems.id, existingItem.id));
    } else {
      await db
        .update(cartItems)
        .set({ quantity: newQty })
        .where(eq(cartItems.id, existingItem.id));
    }
  } else {
    if (quantity > 0) {
      await db.insert(cartItems).values({
        cartId: cart.id,
        dishId,
        quantity,
      });
    }
  }

  // Bump cart version & void active order previews (CART_MUTATED)
  await db
    .update(carts)
    .set({ version: sql`version + 1`, updatedAt: new Date() })
    .where(eq(carts.id, cart.id));

  await db
    .update(orderPreviews)
    .set({ voidedAt: new Date(), voidReason: 'CART_MUTATED' })
    .where(and(eq(orderPreviews.userId, userId), isNull(orderPreviews.consumedAt), isNull(orderPreviews.voidedAt)));

  return await getCartWithItemsService(userId);
}

export async function clearCartService(userId: string) {
  const [cart] = await db.select().from(carts).where(eq(carts.userId, userId));
  if (cart) {
    await db.delete(cartItems).where(eq(cartItems.cartId, cart.id));
    await db.update(carts).set({ restaurantId: null, version: sql`version + 1`, updatedAt: new Date() }).where(eq(carts.id, cart.id));
  }
  return { success: true };
}
