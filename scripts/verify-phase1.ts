import { db } from '../src/db/client';
import { restaurants, dishes, cityAnchors } from '../src/db/schema';
import { sql } from 'drizzle-orm';
import { runSeed } from './seed';

async function verifyPhase1() {
  console.log('🔍 Running Phase 1 real verification checks...');
  try {
    let restRes = await db.select({ count: sql`count(*)` }).from(restaurants);
    let restCount = Number(restRes[0]?.count || 0);

    if (restCount === 0 && process.env.USE_PG_MEM === 'true') {
      console.log('🌱 Database is empty under pg-mem; running seed first...');
      await runSeed();
      restRes = await db.select({ count: sql`count(*)` }).from(restaurants);
      restCount = Number(restRes[0]?.count || 0);
    }

    const dishRes = await db.select({ count: sql`count(*)` }).from(dishes);
    const anchorRes = await db.select().from(cityAnchors);

    const dishCount = Number(dishRes[0]?.count || 0);

    console.log(`📊 Restaurants count: ${restCount} (Expected >= 120)`);
    console.log(`📊 Dishes count: ${dishCount} (Expected >= 3000)`);
    console.log(`📍 City anchors count: ${anchorRes.length}`);

    if (restCount < 120) {
      throw new Error(`Restaurant count ${restCount} is less than 120. Database is not fully seeded.`);
    }
    if (dishCount < 3000) {
      throw new Error(`Dish count ${dishCount} is less than 3000. Database is not fully seeded.`);
    }

    const restaurantCityRes = await db
      .select({ city: restaurants.city })
      .from(restaurants)
      .groupBy(restaurants.city);

    const requiredCities = restaurantCityRes.map((row: any) => row.city);

    for (const city of requiredCities) {
      const anchor = anchorRes.find((a: any) => a.city === city);
      if (!anchor) {
        throw new Error(`Missing required city anchor for: ${city}`);
      }
      console.log(`   - City: ${anchor.city}, Coverage: ${anchor.coveragePct}%, Method: ${anchor.method}`);
      if (anchor.coveragePct < 95) {
        throw new Error(`City anchor ${city} coverage ${anchor.coveragePct}% is below required 95%.`);
      }
    }

    console.log('✅ Phase 1 Verification Checks PASSED successfully!');
    process.exit(0);
  } catch (err: any) {
    console.error('❌ Phase 1 Verification FAILED:', err.message);
    process.exit(1);
  }
}

verifyPhase1();
