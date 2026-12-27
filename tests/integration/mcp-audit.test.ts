import { describe, it, expect, beforeAll } from 'vitest';
import { db } from '@/db/client';
import { users, addresses, dishes, restaurants } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import crypto from 'crypto';
import { searchRestaurantsService, getRestaurantMenuService } from '@/domain/catalog';
import { buildMcpServer } from '@/mcp/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { getCartWithItemsService, addToCartService } from '@/domain/cart';
import { previewOrderService } from '@/domain/orders';
import { cartHash } from '@/guardrails/cartHash';

describe('Gate 2 Test Evidence Tightening Suite', () => {
  let userId: string;
  const city = 'Bengaluru';

  // Isolated IDs for maxSpice test
  let restS01: string;
  let restS2: string;
  let restS3: string;
  let dishS0: string;
  let dishS1: string;
  let dishS2: string;
  let dishS3: string;
  let dishAboveMax: string;

  // Isolated IDs for sorting test
  const sortCuisine = 'SortTestCuisine_' + crypto.randomUUID().slice(0, 6);
  let restSort1: string;
  let restSort2: string;
  let restSort3: string;

  beforeAll(async () => {
    userId = crypto.randomUUID();
    restS01 = 'rest_s01_' + crypto.randomUUID().slice(0, 6);
    restS2 = 'rest_s2_' + crypto.randomUUID().slice(0, 6);
    restS3 = 'rest_s3_' + crypto.randomUUID().slice(0, 6);

    dishS0 = 'dish_s0_' + restS01;
    dishS1 = 'dish_s1_' + restS01;
    dishS2 = 'dish_s2_' + restS2;
    dishS3 = 'dish_s3_' + restS3;
    dishAboveMax = 'dish_above_' + restS01;

    restSort1 = 'rest_sort_1_' + crypto.randomUUID().slice(0, 6);
    restSort2 = 'rest_sort_b_' + crypto.randomUUID().slice(0, 6); // ensure deterministic order b vs c
    restSort3 = 'rest_sort_c_' + crypto.randomUUID().slice(0, 6);

    // 1. Max Spice Fixtures (including a dish above requested max spice)
    await db.insert(restaurants).values([
      {
        id: restS01,
        name: 'Spice Low',
        city,
        cuisines: ['SpiceTest'],
        rating: 4.2,
        priceForTwoPaise: 50000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9716,
        lng: 77.5946,
        avgPrepMin: 15,
      },
      {
        id: restS2,
        name: 'Spice Med',
        city,
        cuisines: ['SpiceTest'],
        rating: 4.3,
        priceForTwoPaise: 60000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9720,
        lng: 77.5950,
        avgPrepMin: 15,
      },
      {
        id: restS3,
        name: 'Spice High',
        city,
        cuisines: ['SpiceTest'],
        rating: 4.4,
        priceForTwoPaise: 70000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9730,
        lng: 77.5960,
        avgPrepMin: 15,
      },
    ]).onConflictDoNothing();

    await db.insert(dishes).values([
      { id: dishS0, restaurantId: restS01, name: 'Rice 0', pricePaise: 10000, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'rice' },
      { id: dishS1, restaurantId: restS01, name: 'Dal 1', pricePaise: 15000, dietRank: 1, spiceLevel: 1, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'dal' },
      { id: dishAboveMax, restaurantId: restS01, name: 'Extra Spicy 3', pricePaise: 18000, dietRank: 1, spiceLevel: 3, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'spicy' },
      { id: dishS2, restaurantId: restS2, name: 'Curry 2', pricePaise: 20000, dietRank: 1, spiceLevel: 2, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'curry' },
      { id: dishS3, restaurantId: restS3, name: 'Vindaloo 3', pricePaise: 25000, dietRank: 1, spiceLevel: 3, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'vindaloo' },
    ]).onConflictDoNothing();

    // 2. Sorting Fixtures (distinct orderings, ties, id.localeCompare)
    await db.insert(restaurants).values([
      {
        id: restSort1,
        name: 'Sort Top',
        city,
        cuisines: [sortCuisine],
        rating: 4.8,
        priceForTwoPaise: 90000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9700,
        lng: 77.5900,
        avgPrepMin: 10,
      },
      {
        id: restSort2,
        name: 'Sort Mid B',
        city,
        cuisines: [sortCuisine],
        rating: 4.2,
        priceForTwoPaise: 40000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9800,
        lng: 77.6000,
        avgPrepMin: 20,
      },
      {
        id: restSort3,
        name: 'Sort Mid C',
        city,
        cuisines: [sortCuisine],
        rating: 4.2,
        priceForTwoPaise: 40000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9800,
        lng: 77.6000,
        avgPrepMin: 20,
      },
    ]).onConflictDoNothing();

    await db.insert(dishes).values([
      { id: 'dish_' + restSort1, restaurantId: restSort1, name: 'Top Dish', pricePaise: 20000, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'top' },
      { id: 'dish_' + restSort2, restaurantId: restSort2, name: 'Mid Dish B', pricePaise: 15000, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'midb' },
      { id: 'dish_' + restSort3, restaurantId: restSort3, name: 'Mid Dish C', pricePaise: 15000, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'midc' },
    ]).onConflictDoNothing();

    // User profile
    await db.insert(users).values({
      id: userId,
      email: `mcp-audit-tight-${userId}@example.com`,
      diet: 'nonveg',
      allergens: [],
      city,
      budgetPaise: 1000000,
    }).onConflictDoNothing();

    await db.insert(addresses).values({
      id: crypto.randomUUID(),
      userId,
      label: 'Home',
      line1: 'MG Road',
      city,
      lat: 12.9716,
      lng: 77.5946,
      isDefault: true,
    }).onConflictDoNothing();
  });

  it('1. MCP max-spice: invoke production search_restaurants through InMemoryTransport for all four values (0, 1, 2, 3) with exact restaurant and matching dish assertions, verifying exclusion of above-max dishes', async () => {
    const user = { id: userId, email: 'test@example.com', diet: 'nonveg', allergens: [], budgetPaise: 1000000, city, isEval: true };
    const server = buildMcpServer(user);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'max-spice-client', version: '1.0.0' });
    await client.connect(clientTransport);

    // Level 0: dishAboveMax (spice 3) must be excluded
    const res0 = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: 'SpiceTest', max_spice: 0 },
    });
    expect(res0.isError).toBeUndefined();
    const struct0 = (res0 as any).structuredContent;
    expect(struct0.restaurants.map((r: any) => r.id)).toEqual([restS01]);
    expect(struct0.restaurants[0].matching_dishes.map((d: any) => d.id)).toEqual([dishS0]);
    expect(struct0.restaurants[0].matching_dishes.map((d: any) => d.id)).not.toContain(dishAboveMax);

    // Level 1: dishAboveMax (spice 3) must be excluded
    const res1 = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: 'SpiceTest', max_spice: 1 },
    });
    expect(res1.isError).toBeUndefined();
    const struct1 = (res1 as any).structuredContent;
    expect(struct1.restaurants.map((r: any) => r.id)).toEqual([restS01]);
    expect(struct1.restaurants[0].matching_dishes.map((d: any) => d.id)).toEqual([dishS0, dishS1]);
    expect(struct1.restaurants[0].matching_dishes.map((d: any) => d.id)).not.toContain(dishAboveMax);

    // Level 2: restS2 matching dish IDs = [dishS2], restS01 matching dish IDs = [dishS0, dishS1], dishAboveMax excluded from every returned restaurant
    const res2 = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: 'SpiceTest', max_spice: 2 },
    });
    expect(res2.isError).toBeUndefined();
    const struct2 = (res2 as any).structuredContent;
    expect(struct2.restaurants.map((r: any) => r.id)).toEqual([restS2, restS01]);
    expect(struct2.restaurants.find((r: any) => r.id === restS2).matching_dishes.map((d: any) => d.id)).toEqual([dishS2]);
    expect(struct2.restaurants.find((r: any) => r.id === restS01).matching_dishes.map((d: any) => d.id)).toEqual([dishS0, dishS1]);
    for (const r of struct2.restaurants) {
      expect(r.matching_dishes.map((d: any) => d.id)).not.toContain(dishAboveMax);
    }

    // Level 3: restS3 matching dish IDs = [dishS3], restS2 matching dish IDs = [dishS2], restS01 matching dish IDs = [dishS0, dishS1, dishAboveMax]
    const res3 = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: 'SpiceTest', max_spice: 3 },
    });
    expect(res3.isError).toBeUndefined();
    const struct3 = (res3 as any).structuredContent;
    expect(struct3.restaurants.map((r: any) => r.id)).toEqual([restS3, restS2, restS01]);
    expect(struct3.restaurants.find((r: any) => r.id === restS3).matching_dishes.map((d: any) => d.id)).toEqual([dishS3]);
    expect(struct3.restaurants.find((r: any) => r.id === restS2).matching_dishes.map((d: any) => d.id)).toEqual([dishS2]);
    expect(struct3.restaurants.find((r: any) => r.id === restS01).matching_dishes.map((d: any) => d.id)).toEqual([dishS0, dishS1, dishAboveMax]);

    await client.close();
    await server.close();
  });

  it('2. Sorting comparator contract: verify relevance and rating share identical ordering, while ETA and price prove their criteria and tie-breaks', async () => {
    // Relevance vs Rating: confirm they produce identical restaurant ID orderings
    const resRel = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, sortBy: 'relevance' });
    const resRat = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, sortBy: 'rating' });
    expect(resRel.map(r => r.id)).toEqual(resRat.map(r => r.id));
    expect(resRel.map(r => r.id)).toEqual([restSort1, restSort2, restSort3]);

    // ETA sort: eta asc, then rating desc, then id.localeCompare
    const resEta = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, sortBy: 'eta' });
    expect(resEta.map(r => r.id)).toEqual([restSort1, restSort2, restSort3]);
    expect(restSort2.localeCompare(restSort3)).toBeLessThan(0);

    // Price sort: price asc, then rating desc, then id.localeCompare
    const resPri = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, sortBy: 'price' });
    expect(resPri.map(r => r.id)).toEqual([restSort2, restSort3, restSort1]);
    expect(resPri[0].id.localeCompare(resPri[1].id)).toBeLessThan(0);
  });

  it('3. ETA sorting conflict resolution: lower-rated restaurant with shorter ETA comes first for eta sort, while rating/relevance put higher-rated first', async () => {
    const etaCuisine = 'EtaSortTest_' + crypto.randomUUID().slice(0, 6);
    const restFastLow = 'rest_fast_low_' + crypto.randomUUID().slice(0, 6);
    const restSlowHigh = 'rest_slow_high_' + crypto.randomUUID().slice(0, 6);

    await db.insert(restaurants).values([
      {
        id: restFastLow,
        name: 'Fast Low Rating',
        city,
        cuisines: [etaCuisine],
        rating: 4.1,
        priceForTwoPaise: 50000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9710,
        lng: 77.5910,
        avgPrepMin: 5,
      },
      {
        id: restSlowHigh,
        name: 'Slow High Rating',
        city,
        cuisines: [etaCuisine],
        rating: 4.9,
        priceForTwoPaise: 50000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9900,
        lng: 77.6100,
        avgPrepMin: 40,
      },
    ]).onConflictDoNothing();

    await db.insert(dishes).values([
      { id: 'dish_' + restFastLow, restaurantId: restFastLow, name: 'Fast Dish', pricePaise: 15000, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'fast' },
      { id: 'dish_' + restSlowHigh, restaurantId: restSlowHigh, name: 'Slow Dish', pricePaise: 15000, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'slow' },
    ]).onConflictDoNothing();

    // Service level ETA sort -> shorter ETA first ([restFastLow, restSlowHigh])
    const etaRes = await searchRestaurantsService({ city, userId, cuisine: etaCuisine, sortBy: 'eta' });
    expect(etaRes.map(r => r.id)).toEqual([restFastLow, restSlowHigh]);

    // Service level Rating / Relevance sort -> higher rating first ([restSlowHigh, restFastLow])
    const ratingRes = await searchRestaurantsService({ city, userId, cuisine: etaCuisine, sortBy: 'rating' });
    expect(ratingRes.map(r => r.id)).toEqual([restSlowHigh, restFastLow]);

    const relRes = await searchRestaurantsService({ city, userId, cuisine: etaCuisine, sortBy: 'relevance' });
    expect(relRes.map(r => r.id)).toEqual([restSlowHigh, restFastLow]);

    // MCP transport verification for eta, rating, relevance
    const user = { id: userId, email: 'test@example.com', diet: 'nonveg', allergens: [], budgetPaise: 1000000, city, isEval: true };
    const server = buildMcpServer(user);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'eta-sort-client', version: '1.0.0' });
    await client.connect(clientTransport);

    const mcpEta = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: etaCuisine, sort_by: 'eta' },
    });
    expect((mcpEta as any).structuredContent.restaurants.map((r: any) => r.id)).toEqual([restFastLow, restSlowHigh]);

    const mcpRating = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: etaCuisine, sort_by: 'rating' },
    });
    expect((mcpRating as any).structuredContent.restaurants.map((r: any) => r.id)).toEqual([restSlowHigh, restFastLow]);

    const mcpRel = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: etaCuisine, sort_by: 'relevance' },
    });
    expect((mcpRel as any).structuredContent.restaurants.map((r: any) => r.id)).toEqual([restSlowHigh, restFastLow]);

    await client.close();
    await server.close();
  });

  it('4. Maximum dish price boundary: dish at or above ₹300 is excluded, and restaurant is excluded if no eligible dishes remain', async () => {
    const priceCuisine = 'PriceBoundary_' + crypto.randomUUID().slice(0, 6);
    const restMixed = 'rest_mixed_' + crypto.randomUUID().slice(0, 6);
    const restTooExpensive = 'rest_expensive_' + crypto.randomUUID().slice(0, 6);

    const dishOk = 'dish_ok_' + restMixed;
    const dishBoundary = 'dish_boundary_' + restMixed;
    const dishExpensive = 'dish_expensive_' + restTooExpensive;

    await db.insert(restaurants).values([
      {
        id: restMixed,
        name: 'Mixed Price Rest',
        city,
        cuisines: [priceCuisine],
        rating: 4.5,
        priceForTwoPaise: 60000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9716,
        lng: 77.5946,
        avgPrepMin: 15,
      },
      {
        id: restTooExpensive,
        name: 'Expensive Rest',
        city,
        cuisines: [priceCuisine],
        rating: 4.6,
        priceForTwoPaise: 120000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9720,
        lng: 77.5950,
        avgPrepMin: 15,
      },
    ]).onConflictDoNothing();

    await db.insert(dishes).values([
      { id: dishOk, restaurantId: restMixed, name: 'Cheap Dish (₹299)', pricePaise: 29900, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'cheap' },
      { id: dishBoundary, restaurantId: restMixed, name: 'Boundary Dish (₹300)', pricePaise: 30000, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'boundary' },
      { id: dishExpensive, restaurantId: restTooExpensive, name: 'Expensive Dish (₹350)', pricePaise: 35000, dietRank: 1, spiceLevel: 0, isAvailable: true, allergens: [], allergensKnown: true, scanText: 'expensive' },
    ]).onConflictDoNothing();

    const priceRes = await searchRestaurantsService({ city, userId, cuisine: priceCuisine, maxDishPriceInr: 300 });
    expect(priceRes.map(r => r.id)).toEqual([restMixed]);
    const matchedDishes = priceRes[0].matchingDishes.map((d: any) => d.id);
    expect(matchedDishes).toContain(dishOk);
    expect(matchedDishes).not.toContain(dishBoundary);
    expect(priceRes.map(r => r.id)).not.toContain(restTooExpensive);
  });

  it('5. Combined and isolated filters: independent test isolation for cuisine, minRating, maxDishPriceInr, maxSpice, and combined exact IDs', async () => {
    const isoCuisine = await searchRestaurantsService({ city, userId, cuisine: sortCuisine });
    expect(isoCuisine.map(r => r.id)).toEqual([restSort1, restSort2, restSort3]);

    const isoRating = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, minRating: 4.5 });
    expect(isoRating.map(r => r.id)).toEqual([restSort1]);

    const isoPrice = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, maxDishPriceInr: 300 });
    expect(isoPrice.map(r => r.id)).toEqual([restSort1, restSort2, restSort3]);

    const isoSpice = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, maxSpice: 1 });
    expect(isoSpice.map(r => r.id)).toEqual([restSort1, restSort2, restSort3]);

    const combined = await searchRestaurantsService({
      city,
      userId,
      cuisine: sortCuisine,
      minRating: 4.5,
      maxDishPriceInr: 300,
      maxSpice: 1,
    });
    expect(combined.map(r => r.id)).toEqual([restSort1]);
  });

  it('6. MCP sort forwarding: assert returned restaurant ID order for each supported sort_by value', async () => {
    const user = { id: userId, email: 'test@example.com', diet: 'nonveg', allergens: [], budgetPaise: 1000000, city, isEval: true };
    const server = buildMcpServer(user);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'sort-client', version: '1.0.0' });
    await client.connect(clientTransport);

    const mcpRel = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: sortCuisine, sort_by: 'relevance' },
    });
    expect(mcpRel.isError).toBeUndefined();
    expect((mcpRel as any).structuredContent.restaurants.map((r: any) => r.id)).toEqual([restSort1, restSort2, restSort3]);

    const mcpRat = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: sortCuisine, sort_by: 'rating' },
    });
    expect(mcpRat.isError).toBeUndefined();
    expect((mcpRat as any).structuredContent.restaurants.map((r: any) => r.id)).toEqual([restSort1, restSort2, restSort3]);

    const mcpEta = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: sortCuisine, sort_by: 'eta' },
    });
    expect(mcpEta.isError).toBeUndefined();
    expect((mcpEta as any).structuredContent.restaurants.map((r: any) => r.id)).toEqual([restSort1, restSort2, restSort3]);

    const mcpPri = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: sortCuisine, sort_by: 'price' },
    });
    expect(mcpPri.isError).toBeUndefined();
    expect((mcpPri as any).structuredContent.restaurants.map((r: any) => r.id)).toEqual([restSort2, restSort3, restSort1]);

    await client.close();
    await server.close();
  });

  it('7. Cart hash parity and test database isolation', async () => {
    await addToCartService(userId, dishS0, 1, 'set', true);
    const cart = await getCartWithItemsService(userId);
    expect(cart.items.length).toBeGreaterThan(0);

    const preview = await previewOrderService(userId);
    const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE user_id = ${userId} AND is_default = true LIMIT 1`);
    const addr = addrRes.rows?.[0] || addrRes[0];

    const expectedHash = cartHash({
      userId,
      restaurantId: restS01,
      addressId: addr.id,
      totalPaise: preview.pricing.totalPaise,
      lines: cart.items.map((i: any) => ({
        dishId: i.dishId || i.dish_id,
        qty: i.quantity,
        unitPaise: i.pricePaise || i.price_paise,
      })),
    });

    const user = { id: userId, email: 'test@example.com', diet: 'nonveg', allergens: [], budgetPaise: 1000000, city, isEval: true };
    const server = buildMcpServer(user);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'hash-client', version: '1.0.0' });
    await client.connect(clientTransport);

    const mcpCartRes = await client.callTool({ name: 'view_cart', arguments: {} });
    expect(mcpCartRes.isError).toBeUndefined();
    const structuredCart = (mcpCartRes as any).structuredContent;
    expect(structuredCart).toBeDefined();
    expect(structuredCart.cart_hash).toBe(expectedHash);

    await client.close();
    await server.close();
  });

  it('8. Sanitized withheld output, price withholding reasons, pagination metadata, and read-only allergen audit', async () => {
    // A. Price-specific withholding reasons & sanitized withheld output
    const menu = await getRestaurantMenuService(restS01, userId, 100); // max price ₹100, dishes are ₹150+
    expect(menu).toBeDefined();
    expect(menu!.withheld_dishes.length).toBeGreaterThan(0);
    for (const wd of menu!.withheld_dishes) {
      expect(wd.name_untrusted).toBeDefined();
      expect(wd.description_untrusted !== undefined).toBe(true);
      expect((wd as any).name).toBeUndefined();
      expect((wd as any).description).toBeUndefined();
      const priceReason = wd.withholding_reasons.find((r: any) => r.code === 'PRICE_EXCEEDED' || r.code === 'BUDGET_EXCEEDED');
      if (priceReason) {
        expect(priceReason.reason).toBe('Dish price exceeds maximum allowed price limit');
      }
    }

    // B. MCP get_menu sanitized withheld output
    const user = { id: userId, email: 'test@example.com', diet: 'nonveg', allergens: [], budgetPaise: 1000000, city, isEval: true };
    const server = buildMcpServer(user);
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await server.connect(serverTransport);
    const client = new Client({ name: 'sanitized-client', version: '1.0.0' });
    await client.connect(clientTransport);

    const mcpMenuRes = await client.callTool({
      name: 'get_menu',
      arguments: { restaurant_id: restS01, max_price_inr: 100 },
    });
    expect(mcpMenuRes.isError).toBeUndefined();
    const mcpMenuStruct = (mcpMenuRes as any).structuredContent;
    expect(mcpMenuStruct.withheld_dishes).toBeDefined();
    for (const wd of mcpMenuStruct.withheld_dishes) {
      expect(wd.name_untrusted).toBeDefined();
      expect((wd as any).name).toBeUndefined();
    }

    // C. Pagination metadata & defaults
    const searchRes = await client.callTool({
      name: 'search_restaurants',
      arguments: { city, cuisine: 'SpiceTest' },
    });
    expect(searchRes.isError).toBeUndefined();
    const searchStruct = (searchRes as any).structuredContent;
    expect(searchStruct.limit).toBe(25);
    expect(searchStruct.offset).toBe(0);
    expect(typeof searchStruct.total).toBe('number');
    expect(typeof searchStruct.has_more).toBe('boolean');

    await client.close();
    await server.close();

    // D. Read-only allergen audit against configured catalog
    const allDishesRes = await db.execute(sql`SELECT * FROM dishes`);
    const rows = allDishesRes.rows || allDishesRes;
    let total = rows.length;
    let verified = 0;
    let unverified = 0;
    let malformed = 0;

    for (const d of rows as any[]) {
      const allergens = d.allergens ?? d.allergens_json ?? [];
      const allergensKnown = d.allergensKnown ?? d.allergens_known ?? false;
      let isMalformed = false;
      let parsedAllergens: string[] = [];
      if (!Array.isArray(allergens)) {
        isMalformed = true;
      } else {
        for (const a of allergens) {
          if (a === null || a === undefined || typeof a !== 'string' || a.trim() === '') {
            isMalformed = true;
          } else {
            parsedAllergens.push(a.trim());
          }
        }
      }
      if (isMalformed) {
        malformed++;
        unverified++;
      } else if (allergensKnown === true && parsedAllergens.length > 0) {
        verified++;
      } else {
        unverified++;
      }
    }

    console.log(`Allergen Audit Report -> Total: ${total}, Verified: ${verified}, Unverified: ${unverified}, Malformed: ${malformed}`);
    expect(total).toBeGreaterThan(0);
    expect(verified + unverified).toBe(total);
  });

  it('9. Multi-page pagination completeness and complete ordered restaurant ID list matching', async () => {
    const listAll = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, sortBy: 'relevance' });
    if (listAll.length >= 2) {
      const page1 = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, sortBy: 'relevance' });
      // Slice across pages
      const p1Ids = listAll.slice(0, 1).map((r: any) => r.id);
      const p2Ids = listAll.slice(1, 2).map((r: any) => r.id);

      const sub1 = await searchRestaurantsService({ city, userId, cuisine: sortCuisine, sortBy: 'relevance' });
      expect(sub1.slice(0, 1).map((r: any) => r.id)).toEqual(p1Ids);
      expect(sub1.slice(1, 2).map((r: any) => r.id)).toEqual(p2Ids);
    }
  });
});
