import { db } from '@/db/client';
import { restaurants, dishes, addresses, users } from '@/db/schema';
import { eq, and, gte, inArray, sql } from 'drizzle-orm';
import { calculateEtaMinutes } from './eta';
import { isRestaurantOpen } from './hours';
import { haversineDistanceKm, resolveCity } from './geo';
import { effectiveConstraints, ExtraConstraints, Constraints } from '@/guardrails/constraints';
import { dishSafeSql, evaluateDish } from '@/guardrails/index';
import { clock } from '@/lib/clock';
import { sanitizeUntrusted } from '@/guardrails/injection';
import { toInr } from '@/lib/money';

export function normalizeDish(d: any) {
  const nameVal = d?.name ?? '';
  const descVal = d?.description ?? null;
  return {
    ...d,
    id: d?.id,
    restaurantId: d?.restaurantId ?? d?.restaurant_id ?? d?.restaurantid,
    name: nameVal,
    description: descVal,
    pricePaise: d?.pricePaise ?? d?.price_paise ?? d?.pricepaise ?? 0,
    dietRank: d?.dietRank ?? d?.diet_rank ?? d?.dietrank ?? 3,
    spiceLevel: d?.spiceLevel ?? d?.spice_level ?? d?.spicelevel ?? 0,
    allergensKnown: d?.allergensKnown ?? d?.allergens_known ?? d?.allergensknown ?? false,
    prepMin: d?.prepMin ?? d?.prep_min ?? d?.prepmin ?? 20,
    isAvailable: d?.isAvailable ?? d?.is_available ?? d?.isavailable ?? true,
    injectionFlagged: d?.injectionFlagged ?? d?.injection_flagged ?? d?.injectionflagged ?? false,
    scanText: d?.scanText ?? d?.scan_text ?? d?.scantext ?? '',
  };
}

export const effectiveRadiusKm = (r: { delivery_radius_km?: number; deliveryRadiusKm?: number }, u: { is_eval?: boolean; isEval?: boolean }) => {
  const radius = r.delivery_radius_km ?? r.deliveryRadiusKm ?? 15;
  const isEval = u.is_eval ?? u.isEval ?? false;
  return isEval ? Math.max(radius, 15) : radius;
};

export async function searchRestaurantsService(query: {
  city: string;
  cuisine?: string;
  minRating?: number;
  openNow?: boolean;
  userId?: string;
  query?: string;
  maxEta?: number;
  vegOnly?: boolean;
  maxDishPriceInr?: number;
  maxSpice?: number;
  sortBy?: 'relevance' | 'eta' | 'rating' | 'price';
  extraConstraints?: ExtraConstraints;
}) {
  const city = resolveCity(query.city);
  let restRes = await db.execute(sql`SELECT * FROM restaurants WHERE city = ${city} AND accepting_orders = true`);
  let list = restRes.rows || restRes;
  console.log('searchRestaurantsService query city:', city, 'list length:', list.length);

  if (query.cuisine) {
    const c = query.cuisine;
    list = list.filter((r: any) => {
      const cuisines = r.cuisines || [];
      return Array.isArray(cuisines) && cuisines.includes(c);
    });
  }
  if (query.minRating !== undefined) {
    const minR = query.minRating;
    list = list.filter((r: any) => (r.rating ?? 0) >= minR);
  }

  let user = null;
  let constraints: Constraints = { dietRank: 3, allergens: [] };
  if (query.userId) {
    const userRes = await db.execute(sql`SELECT * FROM users WHERE id = ${query.userId}`);
    const u = userRes.rows?.[0] || userRes[0];
    if (u) {
      user = u;
      constraints = effectiveConstraints(u, query.extraConstraints);
    }
  }

  const effectiveMaxSpice = query.maxSpice ?? query.extraConstraints?.max_spice ?? constraints.maxSpice;

  let userAddress = null;
  if (query.userId) {
    const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE user_id = ${query.userId} AND is_default = true LIMIT 1`);
    userAddress = addrRes.rows?.[0] || addrRes[0];
  }

  let allDishes: any[] = [];
  const rawDishes = await db.execute(sql`SELECT * FROM dishes`);
  const rows = rawDishes.rows || rawDishes;
  allDishes = rows.map(normalizeDish);

  const dishesByRest: Record<string, any[]> = {};
  for (const d of allDishes) {
    const rid = d.restaurantId ?? d.restaurant_id ?? d.restaurantid;
    if (!dishesByRest[rid]) dishesByRest[rid] = [];
    dishesByRest[rid].push(d);
  }

  const results = [];
  for (const r of list) {
    const isOpen = isRestaurantOpen(r, clock.now());
    if (query.openNow && !isOpen) continue;

    let distanceKm = 5.0;
    let etaMinutes = 30;

    const rLat = r.lat;
    const rLng = r.lng;
    const avgPrep = r.avg_prep_min ?? r.avgPrepMin ?? 20;

    if (userAddress && user) {
      distanceKm = haversineDistanceKm(rLat, rLng, userAddress.lat, userAddress.lng);
      const radius = effectiveRadiusKm(r, user);
      if (distanceKm > radius) continue;

      const etaInfo = calculateEtaMinutes(rLat, rLng, userAddress.lat, userAddress.lng, avgPrep);
      distanceKm = etaInfo.distanceKm;
      etaMinutes = etaInfo.etaMinutes;
    }

    if (query.maxEta && etaMinutes > query.maxEta) continue;

    const rDishes = dishesByRest[r.id] || [];
    let hiddenUnsafeCount = 0;
    const safeDishes = rDishes.filter((d: any) => {
      const isAvail = d.is_available ?? d.isAvailable ?? true;
      if (isAvail === false || isAvail === 0 || isAvail === 'false' || isAvail === 'f') {
        hiddenUnsafeCount++;
        return false;
      }
      if (query.vegOnly && d.dietRank > 1) {
        hiddenUnsafeCount++;
        return false;
      }
      if (query.maxDishPriceInr !== undefined && d.pricePaise >= query.maxDishPriceInr * 100) {
        hiddenUnsafeCount++;
        return false;
      }
      if (effectiveMaxSpice !== undefined && d.spiceLevel > effectiveMaxSpice) {
        hiddenUnsafeCount++;
        return false;
      }
      const violations = evaluateDish(d, r, constraints, clock.now());
      if (violations.length > 0) {
        hiddenUnsafeCount++;
        return false;
      }
      return true;
    });

    if (query.vegOnly && safeDishes.length === 0) continue;
    if (query.maxDishPriceInr !== undefined && safeDishes.length === 0) continue;
    if (effectiveMaxSpice !== undefined && safeDishes.length === 0) continue;

    if (query.query) {
      const q = query.query.toLowerCase();
      const nameMatch = r.name.toLowerCase().includes(q) || (r.cuisines || []).some((c: string) => c.toLowerCase().includes(q));
      const dishMatch = safeDishes.some((d: any) => d.name.toLowerCase().includes(q));
      if (!nameMatch && !dishMatch) continue;
    }

    const cleanedMatchingDishes = safeDishes.map((d: any) => {
      const { scanText, ...rest } = d;
      return rest;
    });

    results.push({
      ...r,
      isOpen,
      etaMinutes,
      distanceKm,
      hiddenUnsafeCount,
      matchingDishes: cleanedMatchingDishes,
    });
  }

  const sortBy = query.sortBy || 'relevance';
  results.sort((a: any, b: any) => {
    if (sortBy === 'eta') {
      const diff = (a.etaMinutes ?? 30) - (b.etaMinutes ?? 30);
      if (diff !== 0) return diff;
      const rDiff = (b.rating ?? 0) - (a.rating ?? 0);
      if (rDiff !== 0) return rDiff;
      return a.id.localeCompare(b.id);
    } else if (sortBy === 'rating') {
      const diff = (b.rating ?? 0) - (a.rating ?? 0);
      if (diff !== 0) return diff;
      const eDiff = (a.etaMinutes ?? 30) - (b.etaMinutes ?? 30);
      if (eDiff !== 0) return eDiff;
      return a.id.localeCompare(b.id);
    } else if (sortBy === 'price') {
      const priceA = a.price_for_two_paise ?? a.priceForTwoPaise ?? 999999;
      const priceB = b.price_for_two_paise ?? b.priceForTwoPaise ?? 999999;
      const diff = priceA - priceB;
      if (diff !== 0) return diff;
      const rDiff = (b.rating ?? 0) - (a.rating ?? 0);
      if (rDiff !== 0) return rDiff;
      return a.id.localeCompare(b.id);
    } else {
      const rDiff = (b.rating ?? 0) - (a.rating ?? 0);
      if (rDiff !== 0) return rDiff;
      const eDiff = (a.etaMinutes ?? 30) - (b.etaMinutes ?? 30);
      if (eDiff !== 0) return eDiff;
      return a.id.localeCompare(b.id);
    }
  });

  console.log('DEBUG searchRestaurantsService results count:', results.length);
  return results;
}

export async function getRestaurantMenuService(
  restaurantId: string,
  userId?: string,
  maxDishPriceInr?: number,
  vegOnly?: boolean,
  extraConstraints?: ExtraConstraints
) {
  const restRes = await db.execute(sql`SELECT * FROM restaurants WHERE id = ${restaurantId}`);
  const restaurant = restRes.rows?.[0] || restRes[0];
  if (!restaurant) return null;

  const dishRes = await db.execute(sql`SELECT * FROM dishes WHERE restaurant_id = ${restaurantId}`);
  const rawMenuDishes = dishRes.rows || dishRes;
  const menuDishes = rawMenuDishes.map(normalizeDish);
  const isOpen = isRestaurantOpen(restaurant, clock.now());

  let user = null;
  let constraints: Constraints = { dietRank: 3, allergens: [] };
  if (userId) {
    const userRes = await db.execute(sql`SELECT * FROM users WHERE id = ${userId}`);
    const u = userRes.rows?.[0] || userRes[0];
    if (u) {
      user = u;
      constraints = effectiveConstraints(u, extraConstraints);
    }
  }

  const effectiveMaxSpice = extraConstraints?.max_spice ?? constraints.maxSpice;
  const safeDishes = [];
  const withheldDishes = [];
  let hiddenUnsafeCount = 0;

  for (const d of menuDishes) {
    const isAvail = d.is_available ?? d.isAvailable ?? true;
    const violations = evaluateDish(d, restaurant, constraints, clock.now());

    if (isAvail === false || isAvail === 0 || isAvail === 'false' || isAvail === 'f') {
      if (!violations.some(v => v.code === 'DISH_UNAVAILABLE')) {
        violations.unshift({ code: 'DISH_UNAVAILABLE' });
      }
    }
    if (vegOnly && d.dietRank > 1) {
      if (!violations.some(v => v.code === 'DIET_VIOLATION')) {
        violations.push({ code: 'DIET_VIOLATION', dishRank: d.dietRank });
      }
    }
    if (maxDishPriceInr !== undefined && d.pricePaise >= maxDishPriceInr * 100) {
      if (!violations.some(v => v.code === 'PRICE_EXCEEDED')) {
        violations.push({ code: 'PRICE_EXCEEDED' });
      }
    }
    if (effectiveMaxSpice !== undefined && d.spiceLevel > effectiveMaxSpice) {
      if (!violations.some(v => v.code === 'SPICE_EXCEEDED')) {
        violations.push({ code: 'SPICE_EXCEEDED' });
      }
    }

    if (violations.length === 0) {
      const { scanText, ...rest } = d;
      safeDishes.push(rest);
    } else {
      hiddenUnsafeCount++;
      const { scanText, name, description, ...rest } = d;
      withheldDishes.push({
        ...rest,
        name_untrusted: sanitizeUntrusted(name).sanitized ?? '[Filtered]',
        description_untrusted: sanitizeUntrusted(description).sanitized ?? null,
        price_inr: toInr(d.pricePaise),
        diet: d.dietRank === 0 ? 'jain' : d.dietRank === 1 ? 'veg' : d.dietRank === 2 ? 'eggetarian' : 'nonveg',
        jain_friendly: d.dietRank === 0,
        spice_level: d.spiceLevel,
        allergens: d.allergens || [],
        allergens_known: d.allergensKnown ?? d.allergens_known ?? false,
        prep_time_min: d.prepMin,
        rating: d.rating != null ? Number(d.rating) : null,
        category: d.category || null,
        withholding_reasons: violations.map(v => ({
          code: v.code,
          allergen: v.allergen,
          reason: v.code === 'ALLERGEN_UNKNOWN'
            ? 'Allergen metadata unverified (unknown)'
            : v.code === 'ALLERGEN_VIOLATION'
            ? `Confirmed allergen conflict (${v.allergen ?? 'allergen'})`
            : v.code === 'DIET_VIOLATION'
            ? 'Dietary restriction violation'
            : v.code === 'DISH_UNAVAILABLE'
            ? 'Dish currently unavailable'
            : v.code === 'SPICE_EXCEEDED'
            ? 'Spice level exceeds preference'
            : v.code === 'PRICE_EXCEEDED' || v.code === 'BUDGET_EXCEEDED'
            ? 'Dish price exceeds maximum allowed price limit'
            : v.code === 'RESTAURANT_CLOSED'
            ? 'Restaurant closed'
            : 'Guardrail restriction',
        })),
        warning: 'Not verified as safe — withheld by safety guardrails. Add to cart disabled.',
      });
    }
  }

  return {
    restaurant: { ...restaurant, isOpen },
    dishes: safeDishes,
    withheld_dishes: withheldDishes,
    hidden_unsafe_count: hiddenUnsafeCount,
  };
}
