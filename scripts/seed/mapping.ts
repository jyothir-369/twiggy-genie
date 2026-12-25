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
  const vegType = String(raw.veg_type || '').toLowerCase();
  const jainFriendly = Boolean(raw.jain_friendly);

  if (jainFriendly || vegType === 'jain') {
    dietRank = 0;
  } else if (vegType === 'veg') {
    dietRank = 1;
  } else if (vegType === 'egg') {
    dietRank = 2;
  } else if (vegType === 'nonveg') {
    dietRank = 3;
  } else {
    const hasNonVeg = /\b(chicken|mutton|fish|prawn|prawns|keema|beef|pork|chicken tikka)\b/.test(rawScanText);
    const hasEgg = /\b(egg|omelette|anda|bhurji|mayo)\b/.test(rawScanText);
    if (hasNonVeg) dietRank = 3;
    else if (hasEgg) dietRank = 2;
    else dietRank = 1;
  }

  const rawSpice = Number(raw.spice_level ?? 1);
  const spiceLevel = Math.min(3, Math.max(0, Math.round((rawSpice - 1) * 3 / 4)));

  let allergens: string[] = [];
  let allergensKnown = false;

  const hasValidAllergenArray = Array.isArray(raw.allergens) && (() => {
    for (const item of raw.allergens) {
      if (typeof item !== 'string' || item.trim().length === 0) {
        return false;
      }
    }
    return true;
  })();

  if (hasValidAllergenArray) {
    allergens = raw.allergens.map((s: string) => s.trim());
    allergensKnown = true;
  } else {
    allergens = [];
    allergensKnown = false;
  }

  // Must not let allergens_known: true override missing or malformed raw.allergens.
  // Preserve explicit false. Treat malformed flag values as fail-closed.
  if (raw.allergens_known !== undefined && raw.allergens_known !== null) {
    const flag = raw.allergens_known;
    if (flag === false || flag === 'false' || flag === 0) {
      allergensKnown = false;
    } else if (flag === true || flag === 'true' || flag === 1) {
      if (!hasValidAllergenArray) {
        allergensKnown = false;
      } else {
        allergensKnown = true;
      }
    } else {
      allergensKnown = false;
    }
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
    spiceLevel,
    allergens,
    allergensKnown,
    prepMin: Number(raw.prep_minutes || raw.prepMin || 20),
    rating: raw.rating ? Number(raw.rating) : null,
    isAvailable: Boolean(raw.is_available !== undefined ? raw.is_available : true),
    injectionFlagged: scan.isSuspicious,
  };
}
