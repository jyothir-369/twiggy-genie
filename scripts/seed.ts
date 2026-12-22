import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { db } from '../src/db/client';
import { restaurants, dishes, cityAnchors, users, addresses, carts } from '../src/db/schema';
import { haversineDistanceKm } from '../src/domain/geo';
import { sanitizeUntrusted } from '../src/guardrails/injection';
import { normalizeAllergens } from '../src/guardrails/allergens';
import { hashPassword } from '../src/auth/password';
import { eq, sql } from 'drizzle-orm';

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

function parseOpenHours(hoursStr?: string): { opensMin: number; closesMin: number } {
  if (!hoursStr || !hoursStr.includes('-')) {
    return { opensMin: 360, closesMin: 1440 };
  }
  const [openPart, closePart] = hoursStr.split('-');
  const [oH, oM] = openPart.split(':').map(Number);
  const [cH, cM] = closePart.split(':').map(Number);
  return {
    opensMin: (oH || 0) * 60 + (oM || 0),
    closesMin: (cH || 0) * 60 + (cM || 0),
  };
}

export async function runSeed() {
  console.log('🌱 Starting deterministic database seeding from data/twiggy_genie_v1/...');

  const file1 = path.join(process.cwd(), 'data/twiggy_genie_v1/restaurants.json');
  const file2 = path.join(process.cwd(), 'data/twiggy_genie_v1/dishes.json');

  const rawRestos = JSON.parse(fs.readFileSync(file1, 'utf-8'));
  const rawDishes = JSON.parse(fs.readFileSync(file2, 'utf-8'));

  console.log(`Loaded ${rawRestos.length} restaurants and ${rawDishes.length} dishes from twiggy_genie_v1.`);

  const cityRestosMap: Record<string, { lat: number; lng: number }[]> = {};

  for (const r of rawRestos) {
    const sanitizedDesc = sanitizeUntrusted(r.description || '');
    const hours = parseOpenHours(r.open_hours);

    if (!cityRestosMap[r.city]) cityRestosMap[r.city] = [];
    cityRestosMap[r.city].push({ lat: r.lat, lng: r.lng });

    await db.insert(restaurants).values({
      id: r.id,
      name: r.name,
      city: r.city,
      locality: r.locality || r.city,
      cuisines: [r.cuisine || 'Multi-cuisine'],
      lat: r.lat,
      lng: r.lng,
      rating: r.rating || 4.5,
      ratingCount: 120,
      priceForTwoPaise: (r.price_band || 2) * 50000,
      opensMin: hours.opensMin,
      closesMin: hours.closesMin,
      isOpenOverride: r.is_open ?? true,
      acceptingOrders: r.is_open ?? true,
      avgPrepMin: 20,
      deliveryRadiusKm: 15,
      description: sanitizedDesc.sanitized,
      injectionFlagged: sanitizedDesc.isSuspicious,
    }).onConflictDoUpdate({
      target: restaurants.id,
      set: {
        name: r.name,
        city: r.city,
        cuisines: [r.cuisine || 'Multi-cuisine'],
        lat: r.lat,
        lng: r.lng,
        rating: r.rating || 4.5,
        priceForTwoPaise: (r.price_band || 2) * 50000,
        opensMin: hours.opensMin,
        closesMin: hours.closesMin,
        isOpenOverride: r.is_open ?? true,
        acceptingOrders: r.is_open ?? true,
        description: sanitizedDesc.sanitized,
        injectionFlagged: sanitizedDesc.isSuspicious,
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

  const dishValues = rawDishes.map((d: any) => {
    const sanitizedName = sanitizeUntrusted(d.name || 'Dish');
    const sanitizedDesc = sanitizeUntrusted(d.description || '');
    const scanText = `${d.name} ${d.description || ''}`.toLowerCase();

    let dietRank = 1;
    if (d.jain_friendly) {
      dietRank = 0;
    } else if (d.veg_type === 'egg') {
      dietRank = 2;
    } else if (d.veg_type === 'nonveg') {
      dietRank = 3;
    } else if (/\b(chicken|mutton|fish|prawn|egg|keema|lamb|pork|beef)\b/i.test(scanText)) {
      dietRank = /\b(chicken|mutton|fish|prawn|egg|keema|lamb|pork|beef)\b/i.test(scanText) ? 3 : 2;
    }

    const spiceLevel = d.spice_level ? Math.min(3, Math.max(0, Math.floor((d.spice_level - 1) * 3 / 4))) : 0;
    const normalizedAllergens = normalizeAllergens(d.allergens || []);

    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: sanitizedName.sanitized || 'Dish',
      description: sanitizedDesc.sanitized,
      scanText,
      category: d.category || 'Main Course',
      pricePaise: Math.round((d.price || 150) * 100),
      dietRank,
      spiceLevel,
      allergens: normalizedAllergens,
      allergensKnown: true,
      prepMin: d.prep_minutes || 15,
      rating: d.rating || 4.2,
      isAvailable: true,
      injectionFlagged: sanitizedName.isSuspicious || sanitizedDesc.isSuspicious,
    };
  });

  for (let i = 0; i < dishValues.length; i += 500) {
    const chunk = dishValues.slice(i, i + 500);
    await db.insert(dishes).values(chunk).onConflictDoNothing();
  }

  // Idempotently upsert demo account: demo@twiggy.com / demo1234
  const demoEmail = 'demo@twiggy.com';
  const passwordHash = await hashPassword('demo1234');
  const [bangaloreAnchor] = await db.select().from(cityAnchors).where(eq(cityAnchors.city, 'Bangalore'));
  const demoLat = bangaloreAnchor?.lat || 12.9716;
  const demoLng = bangaloreAnchor?.lng || 77.5946;

  let [demoUser] = await db.select().from(users).where(eq(users.email, demoEmail));
  if (!demoUser) {
    const userId = crypto.randomUUID();
    const [inserted] = await db.insert(users).values({
      id: userId,
      email: demoEmail,
      passwordHash,
      name: 'Demo User',
      city: 'Bangalore',
      diet: 'veg',
      allergens: ['peanut'],
      budgetPaise: 50000, // ₹500
      isEval: false,
    }).returning();
    demoUser = inserted;
  } else {
    await db.update(users).set({
      passwordHash,
      name: 'Demo User',
      city: 'Bangalore',
      diet: 'veg',
      allergens: ['peanut'],
      budgetPaise: 50000,
    }).where(eq(users.id, demoUser.id));
  }

  const userId = demoUser?.id;
  if (userId) {
    const [existingAddr] = await db.select().from(addresses).where(eq(addresses.userId, userId));
    if (!existingAddr) {
      await db.insert(addresses).values({
        id: crypto.randomUUID(),
        userId,
        label: 'Home',
        line1: 'MG Road, Bangalore',
        city: 'Bangalore',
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

  const counts = {
    restaurants: rawRestos.length,
    dishes: rawDishes.length,
  };

  const anchors = await db.select().from(cityAnchors);
  fs.writeFileSync('seed-report.json', JSON.stringify({ counts, city_anchors: anchors }, null, 2));
  console.log('✅ Seeding complete! seed-report.json written.');
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runSeed().catch(err => {
    console.error('Seed failed:', err);
    process.exit(1);
  });
}
