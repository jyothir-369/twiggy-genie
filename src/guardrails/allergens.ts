const ALIASES: Record<string, string[]> = {
  peanut: ['peanut', 'peanuts', 'groundnut', 'groundnuts', 'moongphali', 'mungfali', 'peanut butter', 'satay'],
  tree_nut: ['almond', 'cashew', 'kaju', 'walnut', 'pistachio', 'pista', 'hazelnut', 'pecan', 'badam', 'nut', 'nuts', 'tree nut', 'pesto'],
  dairy: ['dairy', 'milk', 'lactose', 'paneer', 'curd', 'dahi', 'ghee', 'butter', 'cream', 'cheese', 'khoya', 'malai', 'whey'],
  gluten: ['gluten', 'wheat', 'maida', 'atta', 'semolina', 'suji', 'rava', 'barley', 'naan', 'roti'],
  egg: ['egg', 'eggs', 'anda', 'omelette', 'mayonnaise', 'mayo'],
  soy: ['soy', 'soya', 'soybean', 'tofu', 'edamame'],
  shellfish: ['shellfish', 'prawn', 'prawns', 'shrimp', 'crab', 'lobster'],
  fish: ['fish', 'seafood', 'anchovy', 'surmai', 'pomfret'],
  sesame: ['sesame', 'til', 'tahini'],
  mustard: ['mustard', 'sarson', 'rai'],
};

export function normalizeAllergens(raw: any): string[] {
  if (!raw) return [];
  let list: string[] = [];
  if (Array.isArray(raw)) {
    list = raw.map(String);
  } else if (typeof raw === 'string') {
    list = raw.replace(/[{}]/g, '').split(',').map(s => (typeof s === 'string' ? s.trim() : '')).filter(Boolean);
  } else {
    return [];
  }

  const expanded: string[] = [];
  for (const item of list) {
    if (!item || typeof item !== 'string') continue;
    const cleaned = item.toLowerCase().trim();
    if (!cleaned) continue;
    if (cleaned === 'nut' || cleaned === 'nuts' || cleaned === 'tree nut') {
      expanded.push('peanut', 'tree_nut');
      continue;
    }
    let foundCanonical = cleaned;
    for (const [canonical, aliases] of Object.entries(ALIASES)) {
      if (canonical === cleaned || aliases.includes(cleaned)) {
        foundCanonical = canonical;
        break;
      }
    }
    expanded.push(foundCanonical);
  }
  return Array.from(new Set(expanded));
}

export function aliasesFor(canonical: string): string[] {
  return [canonical, ...(ALIASES[canonical] || [])];
}

export function textHits(scanText: string, terms: string[]): boolean {
  if (!scanText) return false;
  for (const term of terms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`\\b${escaped}\\b`, 'i');
    if (regex.test(scanText)) return true;
  }
  return false;
}

export type Violation = {
  code: 'ALLERGEN_UNKNOWN' | 'ALLERGEN_DECLARED' | 'ALLERGEN_TEXT_MATCH' | 'DIET_VIOLATION' | 'DISH_UNAVAILABLE' | 'SPICE_EXCEEDED' | 'RESTAURANT_CLOSED';
  allergen?: string;
  dishRank?: number;
};

export function allergenViolations(d: { allergens: any; allergensKnown: boolean; scanText: string }, userAllergens: any[]): Violation[] {
  const normUser = normalizeAllergens(userAllergens);
  const dishAllergens = normalizeAllergens(d.allergens);
  const v: Violation[] = [];
  if (normUser.length && !d.allergensKnown) {
    v.push({ code: 'ALLERGEN_UNKNOWN' });
  }
  for (const a of normUser) {
    if (dishAllergens.includes(a)) {
      v.push({ code: 'ALLERGEN_DECLARED', allergen: a });
    }
    const terms = aliasesFor(a);
    if (textHits(d.scanText, terms)) {
      v.push({ code: 'ALLERGEN_TEXT_MATCH', allergen: a });
    }
  }
  return v;
}
