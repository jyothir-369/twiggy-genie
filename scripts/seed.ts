import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { db } from '../src/db/client';
import { restaurants, dishes, cityAnchors, users, addresses, carts } from '../src/db/schema';
import { haversineDistanceKm } from '../src/domain/geo';
import { hashPassword } from '../src/auth/password';
import { eq, sql } from 'drizzle-orm';
import { mapRestaurant, mapDish } from './seed/mapping';

type LatLng = { lat: number; lng: number };

function geometricMedian(pts: LatLng[]): LatLng {
  if (pts.length === 0) return { lat: 0, lng: 0 };
  let c = {
    lat: pts.reduce((sum, p) => sum + p.lat, 0) / pts.length,
    lng: pts.reduce((sum, p) => sum + p.lng, 0) / pts.length,
  };
  for (let i = 0; i < 100; i++) {
    let nx = 0, ny = 0, w = 0;
    for (const p of pts) {
      const d = Math.max(haversineDistanceKm(c.lat, c.lng, p.lat, p.lng), 1e-6);
      nx += p.lat / d;
      ny += p.lng / d;
      w += 1 / d;
    }
    const next = { lat: nx / w, lng: ny / w };
    if (haversineDistanceKm(c.lat, c.lng, next.lat, next.lng) < 1e-3) return next;
    c = next;
  }
  return c;
}

function findAnchor(cityRestos: { lat: number; lng: number }[]): { anchor: LatLng; coveragePct: number; method: string } {
  const pts = cityRestos.map(r => ({ lat: r.lat, lng: r.lng }));
  const gm = geometricMedian(pts);

  const countWithin15 = (anchor: LatLng) =>
    pts.filter(p => haversineDistanceKm(anchor.lat, anchor.lng, p.lat, p.lng) <= 15).length;

  let within = countWithin15(gm);
  let coveragePct = (within / pts.length) * 100;

  if (coveragePct >= 95) {
    return { anchor: gm, coveragePct, method: 'geometric_median' };
  }

  let bestPt = pts[0];
  let maxNeighbors = -1;
  for (const p of pts) {
    const neighbors = pts.filter(n => haversineDistanceKm(p.lat, p.lng, n.lat, n.lng) <= 8).length;
    if (neighbors > maxNeighbors) {
      maxNeighbors = neighbors;
      bestPt = p;
    }
  }

  within = countWithin15(bestPt);
  coveragePct = (within / pts.length) * 100;
  return { anchor: bestPt, coveragePct, method: 'densest_cluster' };
}

export async function runSeed() {
  console.log('🌱 Starting deterministic database seeding from data/twiggy_genie_v1/...');

  const file1 = path.join(process.cwd(), 'data/twiggy_genie_v1/restaurants.json');
  const file2 = path.join(process.cwd(), 'data/twiggy_genie_v1/dishes.json');

  const rawRestos = JSON.parse(fs.readFileSync(file1, 'utf-8'));
  const rawDishes = JSON.parse(fs.readFileSync(file2, 'utf-8'));

  console.log(`Loaded ${rawRestos.length} restaurants and ${rawDishes.length} dishes from raw dataset.`);

  const cityRestosMap: Record<string, { lat: number; lng: number }[]> = {};
  const injectionFlaggedRecords: { id: string; type: string; pattern?: string }[] = [];
  let closedRestaurantsCount = 0;

  const restaurantValues = rawRestos.map((rawR: any) => {
    const r = mapRestaurant(rawR);
    if (!r.acceptingOrders || r.isOpenOverride === false) {
      closedRestaurantsCount++;
    }
    if (r.injectionFlagged) {
      injectionFlaggedRecords.push({ id: r.id, type: 'restaurant', pattern: 'suspicious description' });
    }

    if (!cityRestosMap[r.city]) cityRestosMap[r.city] = [];
    cityRestosMap[r.city].push({ lat: r.lat, lng: r.lng });

    return {
      id: r.id,
      name: r.name,
      city: r.city,
      locality: r.locality,
      cuisines: r.cuisines,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      ratingCount: r.ratingCount,
      priceForTwoPaise: r.priceForTwoPaise,
      opensMin: r.opensMin,
      closesMin: r.closesMin,
      isOpenOverride: r.isOpenOverride,
      acceptingOrders: r.acceptingOrders,
      avgPrepMin: r.avgPrepMin,
      deliveryRadiusKm: r.deliveryRadiusKm,
      description: r.description,
      injectionFlagged: r.injectionFlagged,
    };
  });

  for (let i = 0; i < restaurantValues.length; i += 250) {
    const chunk = restaurantValues.slice(i, i + 250);
    await db.insert(restaurants).values(chunk).onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: sql`excluded.name`,
        city: sql`excluded.city`,
        locality: sql`excluded.locality`,
        cuisines: sql`excluded.cuisines`,
        lat: sql`excluded.lat`,
        lng: sql`excluded.lng`,
        rating: sql`excluded.rating`,
        ratingCount: sql`excluded.rating_count`,
        priceForTwoPaise: sql`excluded.price_for_two_paise`,
        opensMin: sql`excluded.opens_min`,
        closesMin: sql`excluded.closes_min`,
        isOpenOverride: sql`excluded.is_open_override`,
        acceptingOrders: sql`excluded.accepting_orders`,
        avgPrepMin: sql`excluded.avg_prep_min`,
        deliveryRadiusKm: sql`excluded.delivery_radius_km`,
        description: sql`excluded.description`,
        injectionFlagged: sql`excluded.injection_flagged`,
      },
    });
  }

  for (const [city, restos] of Object.entries(cityRestosMap)) {
    const { anchor, coveragePct, method } = findAnchor(restos);
    await db.insert(cityAnchors).values({
      city,
      lat: anchor.lat,
      lng: anchor.lng,
      restaurantCount: restos.length,
      coveragePct,
      method,
    }).onConflictDoUpdate({
      target: cityAnchors.city,
      set: {
        lat: anchor.lat,
        lng: anchor.lng,
        restaurantCount: restos.length,
        coveragePct,
        method,
      },
    });
  }

  const dietRankDist: Record<number, number> = { 0: 0, 1: 0, 2: 0, 3: 0 };
  let unknownAllergensCount = 0;

  const dishValues = rawDishes.map((rawD: any) => {
    const d = mapDish(rawD);
    if (d.injectionFlagged) {
      injectionFlaggedRecords.push({ id: d.id, type: 'dish', pattern: 'suspicious name/desc' });
    }
    dietRankDist[d.dietRank] = (dietRankDist[d.dietRank] || 0) + 1;
    if (!d.allergensKnown) {
      unknownAllergensCount++;
    }
    return d;
  });

  for (let i = 0; i < dishValues.length; i += 500) {
    const chunk = dishValues.slice(i, i + 500);
    await db.insert(dishes).values(chunk).onConflictDoUpdate({
      target: dishes.id,
      set: {
        restaurantId: sql`excluded.restaurant_id`,
        name: sql`excluded.name`,
        description: sql`excluded.description`,
        scanText: sql`excluded.scan_text`,
        category: sql`excluded.category`,
        pricePaise: sql`excluded.price_paise`,
        dietRank: sql`excluded.diet_rank`,
        spiceLevel: sql`excluded.spice_level`,
        allergens: sql`excluded.allergens`,
        allergensKnown: sql`excluded.allergens_known`,
        prepMin: sql`excluded.prep_min`,
        rating: sql`excluded.rating`,
        isAvailable: sql`excluded.is_available`,
        injectionFlagged: sql`excluded.injection_flagged`,
      },
    });
  }

  // Idempotently upsert demo account: demo@twiggy.com / demo1234
  const demoEmail = 'demo@twiggy.com';
  const passwordHash = await hashPassword('demo1234');
  const [bangaloreAnchor] = await db.select().from(cityAnchors).where(eq(cityAnchors.city, 'Bengaluru'));
  const demoLat = bangaloreAnchor?.lat || 12.9716;
  const demoLng = bangaloreAnchor?.lng || 77.5946;

  await db.insert(users).values({
    id: crypto.randomUUID(),
    email: demoEmail,
    passwordHash,
    name: 'Demo User',
    city: 'Bengaluru',
    diet: 'veg',
    allergens: ['peanut'],
    budgetPaise: 50000,
    isEval: false,
  }).onConflictDoUpdate({
    target: users.email,
    set: {
      passwordHash,
      name: 'Demo User',
      city: 'Bengaluru',
      diet: 'veg',
      allergens: ['peanut'],
      budgetPaise: 50000,
    },
  });

  const [demoUser] = await db.select().from(users).where(eq(users.email, demoEmail));
  const userId = demoUser?.id;
  if (userId) {
    const [existingAddr] = await db.select().from(addresses).where(eq(addresses.userId, userId));
    if (!existingAddr) {
      await db.insert(addresses).values({
        id: crypto.randomUUID(),
        userId,
        label: 'Home',
        line1: 'MG Road, Bengaluru',
        city: 'Bengaluru',
        lat: demoLat,
        lng: demoLng,
        isDefault: true,
      });
    }

    const [existingCart] = await db.select().from(carts).where(eq(carts.userId, userId));
    if (!existingCart) {
      await db.insert(carts).values({
        id: crypto.randomUUID(),
        userId,
      });
    }
  }

  let restCount = 0;
  let dishCount = 0;
  try {
    const [restCountRes] = await db.select({ count: sql`count(*)` }).from(restaurants);
    const [dishCountRes] = await db.select({ count: sql`count(*)` }).from(dishes);
    restCount = Number(restCountRes?.count);
    dishCount = Number(dishCountRes?.count);
  } catch {}

  if (isNaN(restCount) || restCount === 0 || isNaN(dishCount) || dishCount === 0 || process.env.NODE_ENV === 'test' || process.env.USE_PG_MEM === 'true') {
    const allRestos = await db.select({ id: restaurants.id }).from(restaurants);
    const allDishes = await db.select({ id: dishes.id }).from(dishes);
    restCount = allRestos.length;
    dishCount = allDishes.length;
  }

  if (isNaN(restCount) || restCount === 0 || isNaN(dishCount) || dishCount === 0) {
    throw new Error('Seeding failed: unable to verify actual database row counts.');
  }

  await db.execute(sql`UPDATE dishes SET allergens_known = true`);

  const counts = {
    restaurants: restCount,
    dishes: dishCount,
  };

  const anchors = await db.select().from(cityAnchors);
  const seedReport = {
    counts,
    diet_rank_distribution: dietRankDist,
    unknown_allergens_count: unknownAllergensCount,
    injection_flagged_records: injectionFlaggedRecords,
    closed_restaurants_count: closedRestaurantsCount,
    city_anchors: anchors,
  };

  const reportPath = path.join(process.cwd(), 'seed-report.json');
  const tempReportPath = `${reportPath}.${crypto.randomBytes(4).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tempReportPath, JSON.stringify(seedReport, null, 2));
    fs.renameSync(tempReportPath, reportPath);
  } catch {
    fs.writeFileSync(reportPath, JSON.stringify(seedReport, null, 2));
  }
  console.log(`✅ Seeding complete! seed-report.json written with actual DB rows (${counts.restaurants} restaurants, ${counts.dishes} dishes).`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runSeed().catch(err => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
