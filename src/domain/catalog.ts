import { db } from '@/db/client';
import { restaurants, dishes, addresses, users } from '@/db/schema';
import { eq, and, gte, sql } from 'drizzle-orm';
import { calculateEtaMinutes } from './eta';
import { isRestaurantOpen } from './hours';
import { haversineDistanceKm } from './geo';
import { checkDiet } from '@/guardrails/diet';
import { checkAllergens } from '@/guardrails/allergens';

export const effectiveRadiusKm = (r: { deliveryRadiusKm: number }, u: { isEval: boolean }) =>
  u.isEval ? Math.max(r.deliveryRadiusKm, 15) : r.deliveryRadiusKm;

export async function searchRestaurantsService(query: {
  city: string;
  cuisine?: string;
  minRating?: number;
  openNow?: boolean;
  userId?: string;
}) {
  const conditions = [eq(restaurants.city, query.city), eq(restaurants.acceptingOrders, true)];

  if (query.cuisine) {
    conditions.push(sql`${query.cuisine} = ANY(${restaurants.cuisines})`);
  }
  if (query.minRating) {
    conditions.push(gte(restaurants.rating, query.minRating));
  }

  const list = await db.select().from(restaurants).where(and(...conditions));

  let userAddress = null;
  let user = null;
  if (query.userId) {
    const [addr] = await db
      .select()
      .from(addresses)
      .where(and(eq(addresses.userId, query.userId), eq(addresses.isDefault, true)));
    userAddress = addr;

    const [u] = await db.select().from(users).where(eq(users.id, query.userId));
    user = u;
  }

  const results = [];
  for (const r of list) {
    const isOpen = isRestaurantOpen(r);
    if (query.openNow && !isOpen) continue;

    let distanceKm = 5.0;
    let etaMinutes = 30;

    if (userAddress && user) {
      distanceKm = haversineDistanceKm(r.lat, r.lng, userAddress.lat, userAddress.lng);
      const radius = effectiveRadiusKm(r, { isEval: user.isEval });
      if (distanceKm > radius) continue;

      const etaInfo = calculateEtaMinutes(r.lat, r.lng, userAddress.lat, userAddress.lng, r.avgPrepMin);
      distanceKm = etaInfo.distanceKm;
      etaMinutes = etaInfo.etaMinutes;
    }

    results.push({
      ...r,
      isOpen,
      etaMinutes,
      distanceKm,
    });
  }

  return results;
}

export async function getRestaurantMenuService(restaurantId: string, userId?: string) {
  const [restaurant] = await db.select().from(restaurants).where(eq(restaurants.id, restaurantId));
  if (!restaurant) return null;

  const menuDishes = await db.select().from(dishes).where(eq(dishes.restaurantId, restaurantId));
  const isOpen = isRestaurantOpen(restaurant);

  let user = null;
  if (userId) {
    const [u] = await db.select().from(users).where(eq(users.id, userId));
    user = u;
  }

  let safeDishes = menuDishes;
  let hiddenUnsafeCount = 0;

  if (user) {
    safeDishes = [];
    for (const d of menuDishes) {
      const dietOk = checkDiet(user.diet, d);
      const allergenOk = !checkAllergens(user.allergens, d.allergens).hasConflict;
      if (dietOk && allergenOk && d.isAvailable) {
        safeDishes.push(d);
      } else {
        hiddenUnsafeCount++;
      }
    }
  }

  return {
    restaurant: { ...restaurant, isOpen },
    dishes: safeDishes,
    hidden_unsafe_count: hiddenUnsafeCount,
  };
}
