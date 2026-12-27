import { describe, it, expect, beforeEach, beforeAll, afterAll } from 'vitest';
import { db } from '@/db/client';
import { users, addresses, restaurants, dishes, carts, cartItems, orderPreviews, orders, apiTokens } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import { addToCartService } from '@/domain/cart';
import { previewOrderService, placeOrderService } from '@/domain/orders';
import { searchRestaurantsService, getRestaurantMenuService } from '@/domain/catalog';
import { POST as cartItemsPost } from '@/app/api/cart/items/route';
import { POST as previewPost } from '@/app/api/orders/preview/route';
import { POST as ordersPost } from '@/app/api/orders/route';
import { GET as restaurantsGet } from '@/app/api/restaurants/route';
import { hashApiToken } from '@/auth/tokens';
import crypto from 'crypto';

describe('Gate 1 Business Logic & Regression Suite', () => {
  let userId: string;
  let addressId: string;
  let restId: string;
  let dishId: string;
  let expensiveDishId: string;
  let nonVegDishId: string;
  let rawToken: string;

  beforeAll(async () => {
    userId = crypto.randomUUID();
    addressId = crypto.randomUUID();
    restId = 'r_gate1_test';
    dishId = 'd_gate1_1';
    expensiveDishId = 'd_gate1_exp';
    nonVegDishId = 'd_gate1_nonveg';

    await db.insert(users).values({
      id: userId,
      email: `gate1-${userId}@example.com`,
      name: 'Gate One User',
      diet: 'veg',
      city: 'Bengaluru',
      budgetPaise: 50000,
      isEval: false,
    }).onConflictDoNothing();

    await db.insert(addresses).values({
      id: addressId,
      userId,
      label: 'Home',
      line1: '123 MG Road',
      city: 'Bengaluru',
      lat: 12.9716,
      lng: 77.5946,
      isDefault: true,
    }).onConflictDoNothing();

    await db.insert(restaurants).values({
      id: restId,
      name: 'Gate 1 Kitchen',
      city: 'Bengaluru',
      lat: 12.9716,
      lng: 77.5946,
      cuisines: ['North Indian'],
      acceptingOrders: true,
      avgPrepMin: 20,
    }).onConflictDoNothing();

    await db.insert(dishes).values([
      {
        id: dishId,
        restaurantId: restId,
        name: 'Veg Curry',
        pricePaise: 15000, // ₹150
        dietRank: 1,
        scanText: 'veg curry',
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
      },
      {
        id: expensiveDishId,
        restaurantId: restId,
        name: 'Super Feast',
        pricePaise: 100000, // ₹1000
        dietRank: 1,
        scanText: 'super feast',
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
      },
      {
        id: nonVegDishId,
        restaurantId: restId,
        name: 'Chicken Kebabs',
        pricePaise: 20000, // ₹200
        dietRank: 3,
        scanText: 'chicken kebabs',
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
      },
    ]).onConflictDoNothing();

    rawToken = 'sk-gate1-' + crypto.randomUUID();
    const tokenHash = hashApiToken(rawToken);
    await db.insert(apiTokens).values({
      id: crypto.randomUUID(),
      userId,
      tokenHash,
      kind: 'mcp',
      expiresAt: new Date(Date.now() + 86400000),
    }).onConflictDoNothing();
  });

  beforeEach(async () => {
    await db.delete(cartItems);
    await db.update(carts).set({ restaurantId: null }).where(eq(carts.userId, userId));
  });

  it('1. Restaurants API forwards veg and max_price filters without confusing with order budget', async () => {
    const req = new Request(`http://localhost:3000/api/restaurants?city=Bengaluru&veg=true&max_price=200`, {
      headers: { authorization: `Bearer ${rawToken}` },
    });
    const res = await restaurantsGet(req);
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.restaurants).toBeDefined();
    const rest = data.restaurants.find((r: any) => r.id === restId);
    expect(rest).toBeDefined();
    // Non-veg dish should be filtered out by veg=true, expensive dish by max_price=200
    const matchingDishes = rest.matchingDishes || [];
    expect(matchingDishes.some((d: any) => d.id === nonVegDishId)).toBe(false);
    expect(matchingDishes.some((d: any) => d.id === expensiveDishId)).toBe(false);
    expect(matchingDishes.some((d: any) => d.id === dishId)).toBe(true);
  });

  it('2. Audit budget enforcement across search, cart and order preview', async () => {
    // Add expensive dish exceeding hard budget cap
    await addToCartService(userId, expensiveDishId, 1, 'add', true);

    const previewReq = new Request('http://localhost:3000/api/orders/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${rawToken}` },
      body: JSON.stringify({ addressId, extraConstraints: { budget_max_inr: 500 } }),
    });
    const previewRes = await previewPost(previewReq);
    expect(previewRes.status).toBe(400);
    const errData = await previewRes.json();
    expect(errData.error.code).toBe('BUDGET_EXCEEDED');
  });

  it('3. Authentication handling in cart-items, order-preview and order-placement return 401 on missing/invalid sessions', async () => {
    const unauthReq1 = new Request('http://localhost:3000/api/cart/items', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer invalid-token' },
      body: JSON.stringify({ dishId, quantity: 1 }),
    });
    const res1 = await cartItemsPost(unauthReq1);
    expect(res1.status).toBe(401);

    const unauthReq2 = new Request('http://localhost:3000/api/orders/preview', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer invalid-token' },
      body: JSON.stringify({ addressId }),
    });
    const res2 = await previewPost(unauthReq2);
    expect(res2.status).toBe(401);

    const unauthReq3 = new Request('http://localhost:3000/api/orders', {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer invalid-token' },
      body: JSON.stringify({ confirmationId: 'cnf_fake' }),
    });
    const res3 = await ordersPost(unauthReq3);
    expect(res3.status).toBe(401);
  });

  it('4. Validate cart quantities: rejects invalid, non-integer, non-positive, and cumulative quantities exceeding limit of 10', async () => {
    // Non-integer quantity
    await expect(addToCartService(userId, dishId, 2.5, 'add', true)).rejects.toThrow();

    // Negative quantity
    await expect(addToCartService(userId, dishId, -1, 'add', true)).rejects.toThrow();

    // Zero quantity on add mode
    await expect(addToCartService(userId, dishId, 0, 'add', true)).rejects.toThrow();

    // Quantity exceeding limit of 10
    await expect(addToCartService(userId, dishId, 11, 'set', true)).rejects.toThrow();

    // Cumulative quantity exceeding limit of 10
    await addToCartService(userId, dishId, 6, 'set', true);
    await expect(addToCartService(userId, dishId, 5, 'add', false)).rejects.toThrow();
  });
});
