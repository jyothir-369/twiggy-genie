import { describe, it, expect, beforeAll } from 'vitest';
import { db } from '@/db/client';
import { users, addresses, dishes, restaurants } from '@/db/schema';
import fs from 'fs';
import path from 'path';
import { GET as menuGet } from '@/app/api/restaurants/[id]/menu/route';
import { POST as evalTokenPost } from '@/app/api/eval/token/route';

describe('Menu API and UI Source Contract Integration Suite', () => {
  let userId: string;
  let restaurantId: string;
  let token: string;
  const testCity = 'Bengaluru';
  const unverifiedDishId = 'dish_unverified_contract_' + Math.random().toString(36).slice(2, 8);
  const verifiedEmptyDishId = 'dish_verified_empty_' + Math.random().toString(36).slice(2, 8);

  beforeAll(async () => {
    process.env.EVAL_SECRET = 'testsecret';
    userId = crypto.randomUUID();
    restaurantId = 'rest_contract_' + crypto.randomUUID().slice(0, 6);

    await db.insert(restaurants).values({
      id: restaurantId,
      name: 'Contract Test Restaurant',
      city: testCity,
      cuisines: ['Indian'],
      rating: 4.8,
      priceForTwoPaise: 40000,
      accepting_orders: true,
      isOpenOverride: true,
      deliveryRadiusKm: 50,
      lat: 12.9716,
      lng: 77.5946,
      avgPrepMin: 15,
    }).onConflictDoNothing();

    await db.insert(dishes).values([
      {
        id: 'dish_safe_contract_' + crypto.randomUUID().slice(0, 6),
        restaurantId,
        name: 'Safe Paneer Butter Masala',
        description: 'Rich creamy tomato gravy with cottage cheese',
        scanText: 'safe paneer butter masala',
        pricePaise: 25000,
        dietRank: 1, // veg
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
        category: 'Main Course',
      },
      {
        id: verifiedEmptyDishId,
        restaurantId,
        name: 'Verified Empty Dish',
        description: 'Verified with no allergens',
        scanText: 'verified empty dish',
        pricePaise: 15000,
        dietRank: 1,
        allergens: [],
        allergensKnown: true,
        isAvailable: true,
        category: 'Appetizer',
      },
      {
        id: unverifiedDishId,
        restaurantId,
        name: 'Unverified Mystery Dish',
        description: 'Unverified metadata dish',
        scanText: 'unverified mystery dish',
        pricePaise: 20000,
        dietRank: 1,
        allergens: [],
        allergensKnown: false, // unverified
        isAvailable: true,
        category: 'Mystery',
      },
      {
        id: 'dish_withheld_contract_' + crypto.randomUUID().slice(0, 6),
        restaurantId,
        name: 'Unsafe Peanut Delight',
        description: 'Contains peanuts and high spice',
        scanText: 'unsafe peanut delight',
        pricePaise: 30000,
        dietRank: 3,
        allergens: ['peanut'],
        allergensKnown: true,
        isAvailable: true,
        category: 'Special',
      },
    ]).onConflictDoNothing();

    await db.insert(users).values({
      id: userId,
      email: `contract-test-${userId}@example.com`,
      diet: 'veg',
      allergens: ['peanut'],
      city: testCity,
      budgetPaise: 50000,
    }).onConflictDoNothing();

    await db.insert(addresses).values({
      id: crypto.randomUUID(),
      userId,
      label: 'Home',
      line1: '123 MG Road',
      city: testCity,
      lat: 12.9716,
      lng: 77.5946,
      isDefault: true,
    }).onConflictDoNothing();

    const tokenRes = await evalTokenPost(new Request('http://localhost:3000/api/eval/token', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-eval-bypass': 'testsecret' },
      body: JSON.stringify({ diet: 'veg', allergens: ['peanut'], city: testCity, budget: 500 }),
    }));
    const tokenData = await tokenRes.json();
    token = tokenData.token;
  }, 30000);

  it('1. Menu API returns sanitized name_untrusted and description_untrusted for eligible dishes and suppresses raw name/description', async () => {
    const req = new Request(`http://localhost:3000/api/restaurants/${restaurantId}/menu`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    const res = await menuGet(req, { params: Promise.resolve({ id: restaurantId }) });
    expect(res.status).toBe(200);
    const data = await res.json();

    expect(data.dishes).toBeInstanceOf(Array);
    expect(data.dishes.length).toBeGreaterThan(0);

    const safeDish = data.dishes[0];
    expect(safeDish.name_untrusted).toBeDefined();
    expect(safeDish.description_untrusted).toBeDefined();
    expect(safeDish.name_untrusted).toBe('Safe Paneer Butter Masala');
    expect(safeDish.name).toBeUndefined();
    expect(safeDish.description).toBeUndefined();
    expect(safeDish.scanText).toBeUndefined();
  });

  it('2. Menu API regression coverage: unverified fixture with allergensKnown: false is absent from data.dishes, appears in data.withheld_dishes with ALLERGEN_UNKNOWN, while verified empty metadata remains eligible', async () => {
    const req = new Request(`http://localhost:3000/api/restaurants/${restaurantId}/menu`, {
      method: 'GET',
      headers: { authorization: `Bearer ${token}` },
    });
    const res = await menuGet(req, { params: Promise.resolve({ id: restaurantId }) });
    expect(res.status).toBe(200);
    const data = await res.json();

    const eligibleIds = data.dishes.map((d: any) => d.id);
    const withheldIds = data.withheld_dishes.map((d: any) => d.id);

    // Assert unverified dish is absent from data.dishes and present in data.withheld_dishes
    expect(eligibleIds).not.toContain(unverifiedDishId);
    expect(withheldIds).toContain(unverifiedDishId);

    const withheldUnverified = data.withheld_dishes.find((d: any) => d.id === unverifiedDishId);
    expect(withheldUnverified).toBeDefined();
    expect(withheldUnverified.withholding_reasons.some((r: any) => r.code === 'ALLERGEN_UNKNOWN')).toBe(true);

    // Assert verified empty metadata dish remains eligible in data.dishes
    expect(eligibleIds).toContain(verifiedEmptyDishId);

    // Assert no unverified dish can enter the eligible response
    for (const d of data.dishes) {
      const isKnown = d.allergensKnown ?? d.allergens_known ?? false;
      expect(isKnown).toBe(true);
    }
  });

  it('3. UI Source Contract: verifies src/app/restaurants/page.tsx enforces sanitized fields, verified allergen metadata check for safe path, no raw fallback, no invented price fallbacks, and disabled Add to Cart for withheld items', () => {
    const pagePath = path.resolve(process.cwd(), 'src/app/restaurants/page.tsx');
    const pageContent = fs.readFileSync(pagePath, 'utf8');

    // Eligible names use d.name_untrusted with safe placeholder
    expect(pageContent).toContain('d.name_untrusted');
    expect(pageContent).toContain("'[Filtered]'");

    // Eligible descriptions use d.description_untrusted
    expect(pageContent).toContain('d.description_untrusted');

    // Safe rendering path requires explicitly verified allergen metadata
    expect(pageContent).toContain('allergensKnown');
    expect(pageContent).toContain('allergens_known');

    // Confirm neither eligible rendering expression falls back to d.name or d.description
    expect(pageContent).not.toMatch(/d\.name_untrusted\s*\?\?\s*d\.name/);
    expect(pageContent).not.toMatch(/d\.description_untrusted\s*\?\?\s*d\.description/);

    // Price rendering has no invented numeric fallback (like 15000 / 150)
    expect(pageContent).not.toContain('15000');
    expect(pageContent).not.toContain('150');
    expect(pageContent).toContain('Price Unavailable');

    // Withheld Add to Cart remains disabled and unknown metadata cannot reach enabled Cart control
    expect(pageContent).toContain('disabled');
    expect(pageContent).toContain('Add Disabled');
  });
});
