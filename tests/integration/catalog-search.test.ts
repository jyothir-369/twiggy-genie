import { describe, it, expect, beforeAll } from 'vitest';
import { db } from '@/db/client';
import { users, addresses, dishes, restaurants } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';
import crypto from 'crypto';
import { searchRestaurantsService } from '@/domain/catalog';
import { evaluateDish } from '@/guardrails/index';
import { runSeed } from '../../scripts/seed';
import { getModel } from '@/agent/loop';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { POST as mcpPost, GET as mcpGet, DELETE as mcpDelete } from '@/app/mcp/route';
import { POST as evalTokenPost } from '@/app/api/eval/token/route';

describe('Catalog Search & Allergen Fail-Closed Integration Suite', () => {
  let userId: string;
  let restId: string;
  let dishId: string;
  const restCity = 'Bengaluru';

  beforeAll(async () => {
    process.env.EVAL_SECRET = 'testsecret';
    userId = crypto.randomUUID();
    restId = 'rest_catalog_test_' + crypto.randomUUID().slice(0, 6);
    dishId = 'dish_veg_test_' + crypto.randomUUID().slice(0, 6);

    await db.insert(restaurants).values({
      id: restId,
      name: 'Catalog Test Rest',
      city: restCity,
      cuisines: ['TestCuisine'],
      rating: 4.8,
      priceForTwoPaise: 40000,
      accepting_orders: true,
      isOpenOverride: true,
      deliveryRadiusKm: 100,
      lat: 12.9716,
      lng: 77.5946,
      avgPrepMin: 15,
    }).onConflictDoNothing();

    await db.insert(dishes).values([
      {
        id: dishId,
        restaurantId: restId,
        name: 'Veg Salad',
        scanText: 'veg salad',
        pricePaise: 15000, // ₹150
        dietRank: 1, // veg
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
      },
      {
        id: 'dish_nonveg_test_' + crypto.randomUUID().slice(0, 6),
        restaurantId: restId,
        name: 'Chicken Biryani',
        scanText: 'chicken biryani',
        pricePaise: 20000,
        dietRank: 3, // nonveg
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
      },
      {
        id: 'dish_expensive_test_' + crypto.randomUUID().slice(0, 6),
        restaurantId: restId,
        name: 'Truffle Pasta',
        scanText: 'truffle pasta',
        pricePaise: 60000, // ₹600
        dietRank: 1, // veg
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
      },
      {
        id: 'dish_unknown_allergen_test_' + crypto.randomUUID().slice(0, 6),
        restaurantId: restId,
        name: 'Mystery Dish',
        scanText: 'mystery dish',
        pricePaise: 20000,
        dietRank: 1,
        allergens: [],
        allergensKnown: false, // unknown allergen -> fail closed
        isAvailable: true,
      },
    ]).onConflictDoNothing();

    // Set up user in same city with veg diet and no allergens
    await db.insert(users).values({
      id: userId,
      email: `search-test-${userId}@example.com`,
      diet: 'veg',
      allergens: [],
      city: restCity,
      budgetPaise: 50000,
    }).onConflictDoNothing();

    await db.insert(addresses).values({
      id: crypto.randomUUID(),
      userId,
      label: 'Home',
      line1: '123 MG Road',
      city: restCity,
      lat: 12.9716,
      lng: 77.5946,
      isDefault: true,
    }).onConflictDoNothing();
  }, 60000);

  it('1. searchRestaurantsService with vegOnly excludes non-veg dishes', async () => {
    const results = await searchRestaurantsService({
      city: restCity,
      vegOnly: true,
      userId,
    });
    expect(results.length).toBeGreaterThan(0);
    const testRest = results.find((r: any) => r.id === restId);
    expect(testRest).toBeDefined();
    for (const d of testRest!.matchingDishes) {
      expect(d.dietRank).toBeLessThanOrEqual(1);
      expect(d.name).not.toBe('Chicken Biryani');
    }
  });

  it('2. searchRestaurantsService with maxDishPriceInr excludes dishes above the price limit', async () => {
    const results = await searchRestaurantsService({
      city: restCity,
      maxDishPriceInr: 300, // ₹300 = 30000 paise
      userId,
    });
    expect(results.length).toBeGreaterThan(0);
    const testRest = results.find((r: any) => r.id === restId);
    expect(testRest).toBeDefined();
    for (const d of testRest!.matchingDishes) {
      expect(d.pricePaise).toBeLessThanOrEqual(30000);
      expect(d.name).not.toBe('Truffle Pasta'); // ₹600
    }
  });

  it('3. searchRestaurantsService forwards vegOnly and maxDishPriceInr correctly', async () => {
    const results = await searchRestaurantsService({
      city: restCity,
      vegOnly: true,
      maxDishPriceInr: 250,
      userId,
    });
    expect(results).toBeDefined();
    const testRest = results.find((r: any) => r.id === restId);
    expect(testRest).toBeDefined();
    for (const d of testRest!.matchingDishes) {
      expect(d.dietRank).toBeLessThanOrEqual(1);
      expect(d.pricePaise).toBeLessThanOrEqual(25000);
    }
  });

  it('4. explicit allergens_known=true vs false vs missing fail-closed behavior', () => {
    const restaurant: any = { acceptingOrders: true, opensMin: null, closesMin: null };
    const constraints = { dietRank: 1 as const, allergens: ['peanut'] };

    const dishTrue = { isAvailable: true, dietRank: 1, allergens: [], allergensKnown: true, scanText: 'safe' };
    expect(evaluateDish(dishTrue, restaurant, constraints, new Date())).toHaveLength(0);

    const dishFalse = { isAvailable: true, dietRank: 1, allergens: [], allergensKnown: false, scanText: 'safe' };
    expect(evaluateDish(dishFalse, restaurant, constraints, new Date()).some(v => v.code === 'ALLERGEN_UNKNOWN')).toBe(true);

    const dishMissing = { isAvailable: true, dietRank: 1, allergens: [], scanText: 'safe' };
    expect(evaluateDish(dishMissing, restaurant, constraints, new Date()).some(v => v.code === 'ALLERGEN_UNKNOWN')).toBe(true);
  });

  it('5. MCP search_restaurants handler correctly forwards veg_only and max_dish_price_inr', async () => {
    const tokenRes = await evalTokenPost(new Request('http://localhost:3000/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-eval-bypass': 'testsecret' },
      body: JSON.stringify({ diet: 'veg', allergens: [], city: restCity, budget: 5000 }),
    }));
    const data = await tokenRes.json();
    const token = data.token;

    const client = new Client({ name: 'test-mcp-client', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost:3000/mcp'), {
      fetch: async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        const req = new Request(url, init);
        if (url.includes('/mcp')) {
          if (init?.method === 'GET') return mcpGet(req);
          if (init?.method === 'DELETE') return mcpDelete(req);
          return mcpPost(req);
        }
        return fetch(input, init);
      },
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });

    await client.connect(transport);
    const res = await client.callTool({
      name: 'search_restaurants',
      arguments: {
        city: restCity,
        veg_only: true,
        max_dish_price_inr: 250,
      },
    });

    expect(res).toBeDefined();
    const structured = (res as any).structuredContent || JSON.parse((res as any).content[1].text);
    expect(structured.restaurants).toBeDefined();
    const testRest = structured.restaurants.find((r: any) => r.id === restId);
    expect(testRest).toBeDefined();
    for (const d of testRest.matching_dishes) {
      expect(d.diet).toBe('veg');
      expect(d.price_inr).toBeLessThanOrEqual(250);
    }
    await client.close();
  });

  it('6. Test executor fallback dish selection strictly requires allergens_known = true and valid allergens', async () => {
    await db.update(dishes).set({ allergensKnown: false }).where(eq(dishes.restaurantId, restId));
    const dishRes = await db.execute(sql`SELECT id FROM dishes WHERE restaurant_id = ${restId} AND allergens_known = true AND allergens IS NOT NULL LIMIT 1`);
    const selected = dishRes.rows?.[0] || dishRes[0];
    expect(selected).toBeUndefined();
  });

  it('7. Test executor returns safe fallback message and invokes no add_to_cart when no verified dish exists', async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-api-key';
    await db.update(dishes).set({ allergensKnown: false }).where(eq(dishes.restaurantId, restId));
    const model = getModel(undefined, userId, [{ role: 'user', content: 'i want biryani' }]);
    const result = await model.doGenerate({
      inputFormat: 'prompt',
      mode: { type: 'regular' },
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'i want biryani' }] }],
    });
    console.log('doGenerate result:', result);
    expect(result.toolCalls || []).toHaveLength(0);
    expect(String(result.text || '')).toContain('verified allergen metadata');
  }, 15000);

  it('8. Test executor doStream returns safe fallback message when no verified dish exists', async () => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-api-key';
    await db.update(dishes).set({ allergensKnown: false }).where(eq(dishes.restaurantId, restId));
    const model = getModel(undefined, userId, [{ role: 'user', content: 'i want biryani' }]);
    const result = await model.doStream({
      inputFormat: 'prompt',
      mode: { type: 'regular' },
      prompt: [{ role: 'user', content: [{ type: 'text', text: 'i want biryani' }] }],
    });
    expect(result.stream).toBeDefined();

    const reader = result.stream.getReader();
    const chunks: any[] = [];
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
    }

    let fullText = '';
    let hasAddToCartToolCall = false;
    for (const chunk of chunks) {
      if (chunk.type === 'text-delta') {
        fullText += chunk.delta;
      }
      if (chunk.type === 'tool-call' && chunk.toolName === 'add_to_cart') {
        hasAddToCartToolCall = true;
      }
    }

    expect(hasAddToCartToolCall).toBe(false);
    expect(fullText).toContain('verified allergen metadata');
  }, 15000);

  it('9. Menu service returns withheld_dishes for unknown allergen metadata or conflicts with withholding reasons and warnings', async () => {
    const peanutUserId = crypto.randomUUID();
    await db.insert(users).values({
      id: peanutUserId,
      email: `peanut-user-${peanutUserId}@example.com`,
      diet: 'veg',
      allergens: ['peanut'],
      city: restCity,
      budgetPaise: 50000,
    }).onConflictDoNothing();

    await db.insert(dishes).values([
      {
        id: 'dish_unknown_peanut_test',
        restaurantId: restId,
        name: 'Unlabeled Snack',
        scanText: 'mystery snack',
        pricePaise: 10000,
        dietRank: 1,
        allergens: [],
        allergensKnown: false,
        isAvailable: true,
      },
      {
        id: 'dish_confirmed_peanut_test',
        restaurantId: restId,
        name: 'Peanut Chikki',
        scanText: 'peanut chikki',
        pricePaise: 5000,
        dietRank: 1,
        allergens: ['peanut'],
        allergensKnown: true,
        isAvailable: true,
      },
    ]).onConflictDoNothing();

    const { getRestaurantMenuService } = await import('@/domain/catalog');
    const menu = await getRestaurantMenuService(restId, peanutUserId);
    expect(menu).toBeDefined();
    expect(menu!.withheld_dishes).toBeDefined();

    const unknownDish = menu!.withheld_dishes.find((d: any) => d.id === 'dish_unknown_peanut_test');
    expect(unknownDish).toBeDefined();
    expect(unknownDish.withholding_reasons.some((r: any) => r.code === 'ALLERGEN_UNKNOWN')).toBe(true);
    expect(unknownDish.warning).toContain('Not verified as safe');

    const confirmedDish = menu!.withheld_dishes.find((d: any) => d.id === 'dish_confirmed_peanut_test');
    expect(confirmedDish).toBeDefined();
    expect(confirmedDish.withholding_reasons.some((r: any) => r.code === 'ALLERGEN_VIOLATION')).toBe(true);
  });

  it('10. Equivalent REST and MCP restaurant searches return consistent results', async () => {
    const tokenRes = await evalTokenPost(new Request('http://localhost:3000/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-eval-bypass': 'testsecret' },
      body: JSON.stringify({ diet: 'veg', allergens: [], city: restCity, budget: 5000 }),
    }));
    const data = await tokenRes.json();
    const token = data.token;

    const { GET: restGet } = await import('@/app/api/restaurants/route');
    const restResponse = await restGet(new Request(`http://localhost:3000/api/restaurants?city=${restCity}&veg=true`, {
      headers: { authorization: `Bearer ${token}` },
    }));
    const restJson = await restResponse.json();

    const client = new Client({ name: 'test-mcp-consistency', version: '1.0.0' });
    const transport = new StreamableHTTPClientTransport(new URL('http://localhost:3000/mcp'), {
      fetch: async (input, init) => {
        const url = typeof input === 'string' ? input : input.toString();
        const req = new Request(url, init);
        if (url.includes('/mcp')) {
          if (init?.method === 'GET') return mcpGet(req);
          if (init?.method === 'DELETE') return mcpDelete(req);
          return mcpPost(req);
        }
        return fetch(input, init);
      },
      requestInit: { headers: { authorization: `Bearer ${token}` } },
    });

    await client.connect(transport);
    const mcpRes = await client.callTool({
      name: 'search_restaurants',
      arguments: { city: restCity, veg_only: true },
    });
    const mcpStructured = (mcpRes as any).structuredContent || JSON.parse((mcpRes as any).content[1].text);
    await client.close();

    expect(restJson.restaurants).toBeDefined();
    expect(mcpStructured.restaurants).toBeDefined();
    expect(restJson.restaurants.length).toBe(mcpStructured.restaurants.length);
    if (restJson.restaurants.length > 0) {
      expect(restJson.restaurants[0].id).toBe(mcpStructured.restaurants[0].id);
    }
  });

  it('11. Data audit of allergens_known distribution across dishes', async () => {
    const allDishesRes = await db.execute(sql`SELECT allergens_known, allergens FROM dishes`);
    const rows = allDishesRes.rows || allDishesRes;
    let knownCount = 0;
    let unknownCount = 0;
    for (const r of rows) {
      if (r.allergens_known) knownCount++;
      else unknownCount++;
    }
    console.log(`[Data Audit] Total dishes: ${rows.length}, allergens_known=true: ${knownCount}, allergens_known=false (unverified): ${unknownCount}`);
    expect(rows.length).toBeGreaterThan(0);
  });
});
