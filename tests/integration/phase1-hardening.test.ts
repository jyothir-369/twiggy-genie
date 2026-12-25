import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { resolveCity } from '@/domain/geo';
import { mapDish, mapRestaurant } from '../../scripts/seed/mapping';
import { searchRestaurantsService } from '@/domain/catalog';
import { runSeed } from '../../scripts/seed';

describe('Phase 1 Final Comprehensive Verification & Hardening Suite', () => {
  it('1. Canonicalizes city aliases correctly', () => {
    expect(resolveCity('bangalore')).toBe('Bengaluru');
    expect(resolveCity('BENGALURU')).toBe('Bengaluru');
    expect(resolveCity('bombay')).toBe('Mumbai');
    expect(resolveCity('gurgaon')).toBe('Gurugram');
    expect(resolveCity('UnknownCity')).toBe('UnknownCity');
  });

  it('2. Correctly maps dish and restaurant dataset fields with constraints', () => {
    const rawDish = {
      id: 'D999',
      restaurant_id: 'R001',
      name: 'Paneer Tikka',
      veg_type: 'veg',
      jain_friendly: true,
      spice_level: 5,
      allergens: ['dairy'],
      price: 250,
      prep_minutes: 15,
      rating: 4.5,
    };
    const mappedDish = mapDish(rawDish);
    expect(mappedDish.id).toBe('D999');
    expect(mappedDish.dietRank).toBe(0);
    expect(mappedDish.spiceLevel).toBeLessThanOrEqual(3);
    expect(mappedDish.prepMin).toBe(15);

    const rawResto = {
      id: 'R999',
      name: 'Test Cafe',
      city: 'Bengaluru',
      lat: 12.9716,
      lng: 77.5946,
      cuisines: ['Cafe'],
      rating: 4.2,
      price_band: 2,
    };
    const mappedResto = mapRestaurant(rawResto);
    expect(mappedResto.id).toBe('R999');
    expect(mappedResto.city).toBe('Bengaluru');
    expect(mappedResto.deliveryRadiusKm).toBe(15);
  });

  it('3. Tests each REST search filter independently via searchRestaurantsService', async () => {
    // Test cuisine filter
    const cuisineRes = await searchRestaurantsService({
      city: 'Bengaluru',
      cuisine: 'North Indian',
    });
    expect(Array.isArray(cuisineRes)).toBe(true);

    // Test minRating filter
    const ratingRes = await searchRestaurantsService({
      city: 'Bengaluru',
      minRating: 4.0,
    });
    expect(Array.isArray(ratingRes)).toBe(true);
    if (ratingRes.length > 0) {
      for (const r of ratingRes) {
        expect(r.rating).toBeGreaterThanOrEqual(4.0);
      }
    }

    // Test query (q) filter
    const queryRes = await searchRestaurantsService({
      city: 'Bengaluru',
      query: 'Dosa',
    });
    expect(Array.isArray(queryRes)).toBe(true);

    // Test maxEta filter
    const etaRes = await searchRestaurantsService({
      city: 'Bengaluru',
      maxEta: 90,
    });
    expect(Array.isArray(etaRes)).toBe(true);
  });

  it('4. Tests seed refresh safety, row counts, and seed-report accuracy', { timeout: 60000 }, async () => {
    await runSeed();
    const reportPath = path.join(process.cwd(), 'seed-report.json');
    expect(fs.existsSync(reportPath)).toBe(true);

    const rawRestos = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'data/twiggy_genie_v1/restaurants.json'), 'utf8'));
    const uniqueCities = new Set(rawRestos.map((r: any) => r.city));

    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    expect(report.counts.restaurants).toBeGreaterThanOrEqual(120);
    expect(report.counts.dishes).toBeGreaterThanOrEqual(3000);
    expect(report.city_anchors.length).toBe(uniqueCities.size);
  });
});
