import { db } from '@/db/client';
import { restaurants, dishes, addresses, users } from '@/db/schema';
import { eq, and, gte, sql } from 'drizzle-orm';
import { calculateEtaMinutes } from './eta';
import { isRestaurantOpen } from './hours';
import { haversineDistanceKm } from './geo';
import { effectiveConstraints, ExtraConstraints, Constraints } from '@/guardrails/constraints';
import { dishSafeSql, evaluateDish } from '@/guardrails/index';
import { clock } from '@/lib/clock';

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
  extraConstraints?: ExtraConstraints;
}) {
  let restRes = await db.execute(sql`SELECT * FROM restaurants WHERE city = ${query.city} AND accepting_orders = true`);
  let list = restRes.rows || restRes;

  if (query.cuisine) {
    const c = query.cuisine;
    list = list.filter((r: any) => {
      const cuisines = r.cuisines || [];
      return Array.isArray(cuisines) && cuisines.includes(c);
    });
  }
  if (query.minRating) {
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

  let userAddress = null;
  if (query.userId) {
    const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE user_id = ${query.userId} AND is_default = true LIMIT 1`);
    userAddress = addrRes.rows?.[0] || addrRes[0];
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

    const dishesRes = await db.execute(sql`SELECT * FROM dishes WHERE restaurant_id = ${r.id}`);
    const rDishes = dishesRes.rows || dishesRes;
    const safeDishes = rDishes.filter((d: any) => {
      const isAvail = d.is_available ?? d.isAvailable ?? true;
      if (isAvail === false || isAvail === 0 || isAvail === 'false' || isAvail === 'f') return false;
      const violations = evaluateDish(d, r, constraints, clock.now());
      return violations.length === 0;
    });

    if (query.query) {
      const q = query.query.toLowerCase();
      const nameMatch = r.name.toLowerCase().includes(q) || (r.cuisines || []).some((c: string) => c.toLowerCase().includes(q));
      const dishMatch = safeDishes.some((d: any) => d.name.toLowerCase().includes(q));
      if (!nameMatch && !dishMatch) continue;
    }

    results.push({
      ...r,
      isOpen,
      etaMinutes,
      distanceKm,
      matchingDishes: safeDishes,
    });
  }

  return results;
}

export async function getRestaurantMenuService(restaurantId: string, userId?: string, extraConstraints?: ExtraConstraints) {
  const restRes = await db.execute(sql`SELECT * FROM restaurants WHERE id = ${restaurantId}`);
  const restaurant = restRes.rows?.[0] || restRes[0];
  if (!restaurant) return null;

  const dishesRes = await db.execute(sql`SELECT * FROM dishes WHERE restaurant_id = ${restaurantId}`);
  const menuDishes = dishesRes.rows || dishesRes;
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

  const safeDishes = [];
  let hiddenUnsafeCount = 0;

  for (const d of menuDishes) {
    const isAvail = d.is_available ?? d.isAvailable ?? true;
    const violations = evaluateDish(d, restaurant, constraints, clock.now());
    if (violations.length === 0 && (isAvail === true || isAvail === 1 || isAvail === 'true' || isAvail === 't')) {
      safeDishes.push(d);
    } else {
      hiddenUnsafeCount++;
    }
  }

  return {
    restaurant: { ...restaurant, isOpen },
    dishes: safeDishes,
    hidden_unsafe_count: hiddenUnsafeCount,
  };
}
