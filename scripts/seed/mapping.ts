import { scanForInjection } from '../../src/guardrails/injection';
import { toPaise } from '../../src/lib/money';

export function mapRestaurant(raw: any) {
  const rawDesc = raw.description || raw.desc || '';
  const scan = scanForInjection(rawDesc);

  return {
    id: String(raw.id),
    name: String(raw.name),
    city: String(raw.city),
    locality: raw.locality ? String(raw.locality) : null,
    cuisines: Array.isArray(raw.cuisines) ? raw.cuisines.map(String) : [],
    lat: Number(raw.lat),
    lng: Number(raw.lng),
    rating: Number(raw.rating || 0),
    ratingCount: Number(raw.rating_count || raw.ratingCount || 0),
    priceForTwoPaise: raw.price_for_two ? toPaise(Number(raw.price_for_two)) : (raw.priceForTwoPaise ? Number(raw.priceForTwoPaise) : null),
    opensMin: raw.opens_min !== undefined ? Number(raw.opens_min) : (raw.opensMin !== undefined ? Number(raw.opensMin) : null),
    closesMin: raw.closes_min !== undefined ? Number(raw.closes_min) : (raw.closesMin !== undefined ? Number(raw.closesMin) : null),
    isOpenOverride: raw.is_open !== undefined ? Boolean(raw.is_open) : (raw.isOpenOverride !== undefined ? Boolean(raw.isOpenOverride) : null),
    acceptingOrders: raw.accepting_orders !== undefined ? Boolean(raw.accepting_orders) : true,
    avgPrepMin: raw.avg_prep_min !== undefined ? Number(raw.avg_prep_min) : 20,
    deliveryRadiusKm: raw.delivery_radius_km !== undefined ? Number(raw.delivery_radius_km) : 15,
    description: scan.isSuspicious ? null : scan.sanitized,
    injectionFlagged: scan.isSuspicious,
  };
}

export function mapDish(raw: any) {
  const rawName = raw.name || '';
  const rawDesc = raw.description || raw.desc || '';
  const fullText = `${rawName} ${rawDesc}`;
  const scan = scanForInjection(fullText);
  const rawScanText = fullText.toLowerCase();

  // Diet rank normalization (0 jain, 1 veg, 2 egg, 3 nonveg)
  let dietRank = 1;
  const isVeg = Boolean(raw.is_veg !== undefined ? raw.is_veg : raw.isVeg);
  const isJain = Boolean(raw.is_jain !== undefined ? raw.is_jain : raw.isJain);
  const hasEgg = /\b(egg|omelette|anda|bhurji|mayo)\b/.test(rawScanText);
  const hasNonVeg = /\b(chicken|mutton|fish|prawn|prawns|keema|beef|pork|chicken tikka)\b/.test(rawScanText);

  if (hasNonVeg) {
    dietRank = 3;
  } else if (hasEgg) {
    dietRank = 2;
  } else if (isJain) {
    dietRank = 0;
  } else if (isVeg) {
    dietRank = 1;
  } else {
    dietRank = 3;
  }

  return {
    id: String(raw.id),
    restaurantId: String(raw.restaurant_id || raw.restaurantId),
    name: String(raw.name),
    description: scan.isSuspicious ? null : scan.sanitized,
    scanText: rawScanText,
    category: raw.category ? String(raw.category) : null,
    pricePaise: toPaise(Number(raw.price || raw.pricePaise || 0)),
    dietRank,
    spiceLevel: Number(raw.spice_level !== undefined ? raw.spice_level : (raw.spiceLevel !== undefined ? raw.spiceLevel : 0)),
    allergens: Array.isArray(raw.allergens) ? raw.allergens.map(String) : [],
    allergensKnown: raw.allergens_known !== undefined ? Boolean(raw.allergens_known) : true,
    prepMin: Number(raw.prep_min || raw.prepMin || 20),
    rating: raw.rating ? Number(raw.rating) : null,
    isAvailable: Boolean(raw.is_available !== undefined ? raw.is_available : (raw.isAvailable !== undefined ? raw.isAvailable : true)),
    injectionFlagged: scan.isSuspicious,
  };
}
