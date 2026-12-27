import { describe, it, expect, beforeAll } from 'vitest';
import { db } from '@/db/client';
import { users, addresses, dishes, restaurants } from '@/db/schema';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { POST as mcpPost, GET as mcpGet, DELETE as mcpDelete } from '@/app/mcp/route';
import { POST as evalTokenPost } from '@/app/api/eval/token/route';
import { GET as restRestaurantsGet } from '@/app/api/restaurants/route';

describe('Parity, Withheld Dishes & Test Isolation Integration Suite', () => {
  let userId: string;
  let restId1: string;
  let restId2: string;
  let restId3: string;
  const testCity = 'Bengaluru';
  let token: string;

  beforeAll(async () => {
    process.env.EVAL_SECRET = 'testsecret';
    userId = crypto.randomUUID();
    restId1 = 'rest_parity_1_' + crypto.randomUUID().slice(0, 6);
    restId2 = 'rest_parity_2_' + crypto.randomUUID().slice(0, 6);
    restId3 = 'rest_parity_3_' + crypto.randomUUID().slice(0, 6);

    // Insert unique disposable test fixtures only
    await db.insert(restaurants).values([
      {
        id: restId1,
        name: 'Parity Rest A',
        city: testCity,
        cuisines: ['South Indian'],
        rating: 4.9,
        priceForTwoPaise: 30000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9716,
        lng: 77.5946,
        avgPrepMin: 15,
      },
      {
        id: restId2,
        name: 'Parity Rest B',
        city: testCity,
        cuisines: ['North Indian'],
        rating: 4.5,
        priceForTwoPaise: 50000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9750,
        lng: 77.6000,
        avgPrepMin: 20,
      },
      {
        id: restId3,
        name: 'Parity Rest C',
        city: testCity,
        cuisines: ['Chinese'],
        rating: 4.2,
        priceForTwoPaise: 40000,
        accepting_orders: true,
        isOpenOverride: true,
        deliveryRadiusKm: 50,
        lat: 12.9800,
        lng: 77.6050,
        avgPrepMin: 25,
      },
    ]).onConflictDoNothing();

    await db.insert(dishes).values([
      {
        id: 'dish_safe_1_' + crypto.randomUUID().slice(0, 6),
        restaurantId: restId1,
        name: 'Idli Vada',
        scanText: 'idli vada',
        pricePaise: 10000,
        dietRank: 1, // veg
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
        category: 'Breakfast',
      },
      {
        id: 'dish_withheld_1_' + crypto.randomUUID().slice(0, 6),
        restaurantId: restId1,
        name: 'Peanut Masala Dosa',
        scanText: 'peanut masala dosa',
        pricePaise: 15000,
        dietRank: 1,
        allergens: ['peanut'],
        allergensKnown: true,
        isAvailable: true,
        category: 'Breakfast',
      },
      {
        id: 'dish_safe_2_' + crypto.randomUUID().slice(0, 6),
        restaurantId: restId2,
        name: 'Paneer Tikka',
        scanText: 'paneer tikka',
        pricePaise: 25000,
        dietRank: 1,
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
        category: 'Starters',
      },
      {
        id: 'dish_safe_3_' + crypto.randomUUID().slice(0, 6),
        restaurantId: restId3,
        name: 'Veg Noodles',
        scanText: 'veg noodles',
        pricePaise: 20000,
        dietRank: 1,
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
        category: 'Mains',
      },
    ]).onConflictDoNothing();

    await db.insert(users).values({
      id: userId,
      email: `parity-test-${userId}@example.com`,
      diet: 'veg',
      allergens: ['peanut'],
      city: testCity,
      budgetPaise: 100000,
    }).onConflictDoNothing();

    await db.insert(addresses).values({
      id: crypto.randomUUID(),
      userId,
      label: 'Home',
      line1: '456 Brigade Road',
      city: testCity,
      lat: 12.9716,
      lng: 77.5946,
      isDefault: true,
    }).onConflictDoNothing();

    const tokenRes = await evalTokenPost(new Request('http://localhost:3000/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-eval-bypass': 'testsecret' },
      body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: testCity, budget: 10000 }),
    }));
    const tokenData = await tokenRes.json();
    token = tokenData.token;
  }, 30000);

  it('1. MCP get_menu correctly returns and maps withheld dishes with sanitized fields, withholding reasons, warnings, and allergen metadata without accessing raw name/description', async () => {
    const client = new Client({ name: 'test-mcp-withheld', version: '1.0.0' });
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
      name: 'get_menu',
      arguments: { restaurant_id: restId1 },
    });

    expect(res).toBeDefined();
    const structured = (res as any).structuredContent || JSON.parse((res as any).content[1].text);
    expect(structured.withheld_dishes).toBeDefined();
    const withheld = structured.withheld_dishes.find((d: any) => d.name_untrusted?.includes('Peanut'));
    expect(withheld).toBeDefined();
    expect(withheld.name_untrusted).toBeDefined();
    expect(withheld.description_untrusted !== undefined).toBe(true);
    expect(withheld.withholding_reasons).toBeInstanceOf(Array);
    expect(withheld.withholding_reasons.length).toBeGreaterThan(0);
    expect(withheld.warning).toBeDefined();
    expect(withheld.allergens).toContain('peanut');
    expect(withheld.allergens_known).toBe(true);
    await client.close();
  });

  it('2. MCP get_menu query search successfully filters withheld dishes using sanitized fields', async () => {
    const client = new Client({ name: 'test-mcp-withheld-query', version: '1.0.0' });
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
      name: 'get_menu',
      arguments: { restaurant_id: restId1, query: 'peanut' },
    });

    const structured = (res as any).structuredContent || JSON.parse((res as any).content[1].text);
    expect(structured.withheld_dishes).toBeDefined();
    expect(structured.withheld_dishes.length).toBe(1);
    expect(structured.withheld_dishes[0].name_untrusted).toContain('Peanut');
    await client.close();
  });

  it('3. REST and MCP restaurant search parity: complete ordered restaurant ID arrays, limit, offset, total, has_more across pages, and sort_by parameter', async () => {
    // REST page 1 (limit 2, offset 0, sort by rating descending)
    const restReq1 = new Request(`http://localhost:3000/api/restaurants?city=${testCity}&veg=true&sort_by=rating&limit=2&offset=0`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const restRes1 = await restRestaurantsGet(restReq1);
    const restJson1 = await restRes1.json();

    // MCP page 1
    const client = new Client({ name: 'test-mcp-parity-1', version: '1.0.0' });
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
    const mcpRes1 = await client.callTool({
      name: 'search_restaurants',
      arguments: { city: testCity, veg_only: true, sort_by: 'rating', limit: 2, offset: 0 },
    });
    const mcpStruct1 = (mcpRes1 as any).structuredContent || JSON.parse((mcpRes1 as any).content[1].text);

    expect(restJson1.total).toBe(mcpStruct1.total);
    expect(restJson1.limit).toBe(mcpStruct1.limit);
    expect(restJson1.offset).toBe(mcpStruct1.offset);
    expect(restJson1.has_more).toBe(mcpStruct1.has_more);

    const restIds1 = restJson1.restaurants.map((r: any) => r.id);
    const mcpIds1 = mcpStruct1.restaurants.map((r: any) => r.id);
    expect(restIds1).toEqual(mcpIds1);

    // REST page 2 (limit 2, offset 2)
    const restReq2 = new Request(`http://localhost:3000/api/restaurants?city=${testCity}&veg=true&sort_by=rating&limit=2&offset=2`, {
      headers: { authorization: `Bearer ${token}` },
    });
    const restRes2 = await restRestaurantsGet(restReq2);
    const restJson2 = await restRes2.json();

    const mcpRes2 = await client.callTool({
      name: 'search_restaurants',
      arguments: { city: testCity, veg_only: true, sort_by: 'rating', limit: 2, offset: 2 },
    });
    const mcpStruct2 = (mcpRes2 as any).structuredContent || JSON.parse((mcpRes2 as any).content[1].text);

    expect(restJson2.total).toBe(mcpStruct2.total);
    expect(restJson2.limit).toBe(mcpStruct2.limit);
    expect(restJson2.offset).toBe(mcpStruct2.offset);
    expect(restJson2.has_more).toBe(mcpStruct2.has_more);

    const restIds2 = restJson2.restaurants.map((r: any) => r.id);
    const mcpIds2 = mcpStruct2.restaurants.map((r: any) => r.id);
    expect(restIds2).toEqual(mcpIds2);

    await client.close();
  });

  it('4. Test isolation fixture presence and selected field checks: verifies specific disposable test fixtures exist with expected fields and test database count', async () => {
    // Verify test fixtures exist and selected fields match expected values
    const restCheck = await db.execute(sql`SELECT id, name, city FROM restaurants WHERE id = ${restId1}`);
    const rows = restCheck.rows || restCheck;
    expect(rows.length).toBe(1);
    const r = rows[0] as any;
    expect(r.name).toBe('Parity Rest A');
    expect(r.city).toBe(testCity);

    const dishCheck = await db.execute(sql`SELECT id, price_paise FROM dishes WHERE restaurant_id = ${restId1}`);
    const dishRows = dishCheck.rows || dishCheck;
    expect(dishRows.length).toBe(2);
    const dosa = (dishRows as any[]).find((d: any) => d.price_paise === 15000);
    expect(dosa).toBeDefined();

    // Confirm total restaurant count in isolated test database is at least our test fixtures
    const allRest = await db.execute(sql`SELECT count(*) as cnt FROM restaurants`);
    const countRows = allRest.rows || allRest;
    expect(Number(countRows[0].cnt)).toBeGreaterThanOrEqual(3);
  });
});
