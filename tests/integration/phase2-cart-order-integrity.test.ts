import { describe, it, expect, beforeEach } from 'vitest';
import { db } from '@/db/client';
import { users, addresses, restaurants, dishes, carts, cartItems, orderPreviews, orders, orderEvents } from '@/db/schema';
import { eq, and, isNull, sql } from 'drizzle-orm';
import { addToCartService, clearCartService, getCartWithItemsService, getOrCreateCart } from '@/domain/cart';
import { previewOrderService, placeOrderService, cancelOrderService, trackOrderService } from '@/domain/orders';
import { updateUserProfileService } from '@/domain/profile';
import { syncOrder } from '@/domain/simulator';
import crypto from 'crypto';

describe('Phase 2, Batch 1: Final Race Verification & Integrity Suite', () => {
  let userId: string;
  let addressId: string;
  let rest1Id: string;
  let rest2Id: string;
  let dish1Id: string;
  let dish2Id: string;

  beforeEach(async () => {
    userId = crypto.randomUUID();
    addressId = crypto.randomUUID();
    rest1Id = 'R_TEST_1';
    rest2Id = 'R_TEST_2';
    dish1Id = 'D_TEST_1';
    dish2Id = 'D_TEST_2';

    // Create user
    await db.insert(users).values({
      id: userId,
      email: `test-${userId}@example.com`,
      name: 'Test User',
      diet: 'veg',
      city: 'Bengaluru',
      budgetPaise: 100000,
      isEval: false,
    }).onConflictDoNothing();

    // Create address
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

    await db.insert(restaurants).values([
      { id: rest1Id, name: 'Rest One', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, cuisines: [], acceptingOrders: true },
      { id: rest2Id, name: 'Rest Two', city: 'Bengaluru', lat: 12.9720, lng: 77.5950, cuisines: [], acceptingOrders: true },
    ]).onConflictDoNothing();

    await db.insert(dishes).values([
      { id: dish1Id, restaurantId: rest1Id, name: 'Paneer Tikka', pricePaise: 25000, dietRank: 1, scanText: 'paneer tikka', isAvailable: true, allergens: [], allergensKnown: true },
      { id: dish2Id, restaurantId: rest2Id, name: 'Veg Biryani', pricePaise: 30000, dietRank: 1, scanText: 'veg biryani', isAvailable: true, allergens: [], allergensKnown: true },
    ]).onConflictDoNothing();
  });

  it('1. Fixes cross-restaurant cart replacement so the new restaurant ID is always persisted correctly', async () => {
    await addToCartService(userId, dish1Id, 1, 'add', false);
    let cart = await getCartWithItemsService(userId);
    expect(cart.restaurant?.id).toBe(rest1Id);

    await expect(addToCartService(userId, dish2Id, 1, 'add', false)).rejects.toThrow();

    const updated = await addToCartService(userId, dish2Id, 2, 'add', true);
    expect(updated.restaurant?.id).toBe(rest2Id);
    expect(updated.items.length).toBe(1);
    expect(updated.items[0].dishId).toBe(dish2Id);
    expect(updated.items[0].quantity).toBe(2);
  });

  it('2. Makes clear-cart invalidate all active, unconsumed previews', async () => {
    await addToCartService(userId, dish1Id, 1, 'add', false);
    const preview = await previewOrderService(userId, addressId);
    expect(preview.confirmationId).toBeDefined();

    await clearCartService(userId);

    const prevRes = await db.execute(sql`SELECT * FROM order_previews WHERE id = ${preview.confirmationId}`);
    const prevRow = prevRes.rows?.[0] || prevRes[0];
    expect(prevRow.voided_at || prevRow.voidedAt).not.toBeNull();
    expect(prevRow.void_reason || prevRow.voidReason).toBe('CART_MUTATED');
  });

  it('3. Handles concurrent cart mutations and first-cart-creation races safely with exact final quantities and single cart row', async () => {
    // Concurrent first-cart-creation race test
    const newUserId = crypto.randomUUID();
    await db.insert(users).values({ id: newUserId, email: `new-${newUserId}@example.com`, name: 'New', city: 'Bengaluru' });
    await db.insert(addresses).values({ id: crypto.randomUUID(), userId: newUserId, label: 'Home', line1: 'MG Road', city: 'Bengaluru', lat: 12.9716, lng: 77.5946, isDefault: true });

    const createPromises = [
      getOrCreateCart(newUserId),
      getOrCreateCart(newUserId),
      addToCartService(newUserId, dish1Id, 1, 'add', false),
    ];
    await Promise.all(createPromises);

    const cartCheck = await getCartWithItemsService(newUserId);
    expect(cartCheck.items.length).toBe(1);

    // Explicitly assert that exactly one cart row exists for the user
    const cartsRes = await db.execute(sql`SELECT * FROM carts WHERE user_id = ${newUserId}`);
    const cartsList = cartsRes.rows || cartsRes;
    expect(cartsList.length).toBe(1);

    // Concurrent cart additions for existing cart
    await clearCartService(userId);
    const p1 = addToCartService(userId, dish1Id, 1, 'add', false);
    const p2 = addToCartService(userId, dish1Id, 2, 'add', false);
    const p3 = addToCartService(userId, dish1Id, 1, 'add', false);
    await Promise.all([p1, p2, p3]);

    const finalCart = await getCartWithItemsService(userId);
    expect(finalCart.items.length).toBe(1);
    expect(finalCart.items[0].quantity).toBe(4);
  });

  it('4. Clears restaurant_id when the final item is removed from cart', async () => {
    await addToCartService(userId, dish1Id, 1, 'add', false);
    let cart = await getCartWithItemsService(userId);
    expect(cart.restaurant?.id).toBe(rest1Id);

    // Remove final item by setting quantity to 0
    await addToCartService(userId, dish1Id, 0, 'set', false);
    cart = await getCartWithItemsService(userId);
    expect(cart.items.length).toBe(0);
    expect(cart.restaurant).toBeNull();
  });

  it('5. Makes cancellation atomic, enforces user ownership/status, and prevents sync from overwriting CANCELLED', async () => {
    await addToCartService(userId, dish1Id, 1, 'add', false);
    const preview = await previewOrderService(userId, addressId);
    const orderRes = await placeOrderService(userId, preview.confirmationId);
    const orderId = orderRes.order_id;

    // Unauthorized user cannot cancel
    const otherUserId = crypto.randomUUID();
    await db.insert(users).values({ id: otherUserId, email: 'other@example.com', name: 'Other', city: 'Bengaluru' });
    await expect(cancelOrderService(otherUserId, orderId)).rejects.toThrow();

    // Authorized user cancels successfully
    const cancelled = await cancelOrderService(userId, orderId);
    expect(cancelled.status).toBe('CANCELLED');

    // Attempting to syncOrder after cancellation does not overwrite CANCELLED status
    const synced = await syncOrder(orderId, userId);
    expect(synced?.status).toBe('CANCELLED');

    const eventsRes = await db.execute(sql`SELECT * FROM order_events WHERE order_id = ${orderId}`);
    const events = eventsRes.rows || eventsRes;
    expect(events.some((e: any) => e.status === 'CANCELLED')).toBe(true);
  });

  it('6. Makes order synchronization user-scoped', async () => {
    await addToCartService(userId, dish1Id, 1, 'add', false);
    const preview = await previewOrderService(userId, addressId);
    const orderRes = await placeOrderService(userId, preview.confirmationId);
    const orderId = orderRes.order_id;

    const otherUserId = crypto.randomUUID();
    await db.insert(users).values({ id: otherUserId, email: 'other2@example.com', name: 'Other2', city: 'Bengaluru' });

    await expect(trackOrderService(otherUserId, orderId)).rejects.toThrow();
    await expect(syncOrder(orderId, otherUserId)).rejects.toThrow();
  });

  it('7. Refines profile preview invalidation (only preview-affecting updates void active previews)', async () => {
    await addToCartService(userId, dish1Id, 1, 'add', false);
    const preview = await previewOrderService(userId, addressId);
    expect(preview.confirmationId).toBeDefined();

    // Updating name only should NOT invalidate active preview
    await updateUserProfileService(userId, { name: 'Updated Name' });
    let prevRes = await db.execute(sql`SELECT * FROM order_previews WHERE id = ${preview.confirmationId}`);
    let prevRow = prevRes.rows?.[0] || prevRes[0];
    expect(prevRow.voided_at || prevRow.voidedAt).toBeNull();

    // Updating budget should invalidate active preview
    await updateUserProfileService(userId, { budgetPaise: 500 });
    prevRes = await db.execute(sql`SELECT * FROM order_previews WHERE id = ${preview.confirmationId}`);
    prevRow = prevRes.rows?.[0] || prevRes[0];
    expect(prevRow.voided_at || prevRow.voidedAt).not.toBeNull();
    expect(prevRow.void_reason || prevRow.voidReason).toBe('PROFILE_CHANGED');
  });

  it('8. Genuine cancellation-versus-sync race safety', async () => {
    await addToCartService(userId, dish1Id, 1, 'add', false);
    const preview = await previewOrderService(userId, addressId);
    const orderRes = await placeOrderService(userId, preview.confirmationId);
    const orderId = orderRes.order_id;

    // Genuine race test: concurrent cancellation and synchronization
    const cancelPromise = cancelOrderService(userId, orderId);
    const syncPromise = syncOrder(orderId, userId);

    const [cancelledResult, syncedResult] = await Promise.all([cancelPromise, syncPromise]);
    expect(cancelledResult.status).toBe('CANCELLED');

    // Verify database state directly: verify database never leaves order as anything other than CANCELLED
    const orderDbRes = await db.execute(sql`SELECT status FROM orders WHERE id = ${orderId}`);
    const orderRow = orderDbRes.rows?.[0] || orderDbRes[0];
    expect(orderRow.status).toBe('CANCELLED');
    expect(syncedResult?.status).toBe('CANCELLED');
  });
});
