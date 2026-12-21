import { DIET_RANK, Diet } from './diet';
import { normalizeAllergens } from './allergens';
import { toPaise } from '@/lib/money';

export type Constraints = {
  dietRank: 0 | 1 | 2 | 3;
  allergens: string[];
  maxSpice?: 0 | 1 | 2 | 3;
  budgetHardPaise?: number;
};

export type Profile = {
  diet: 'jain' | 'veg' | 'eggetarian' | 'nonveg';
  allergens: string[];
  budgetPaise?: number;
};

export type ExtraConstraints = {
  diet?: 'jain' | 'veg' | 'eggetarian' | 'nonveg';
  exclude_allergens?: string[];
  max_spice?: 0 | 1 | 2 | 3;
  budget_max_inr?: number;
};

export function effectiveConstraints(profile: Profile, extra?: ExtraConstraints): Constraints {
  const profileRank = DIET_RANK[profile.diet] ?? 3;
  const extraRank = extra?.diet ? DIET_RANK[extra.diet] : 3;
  const dietRank = Math.min(profileRank, extraRank) as 0 | 1 | 2 | 3;

  const profileAllergens = normalizeAllergens(profile.allergens || []);
  const extraAllergens = normalizeAllergens(extra?.exclude_allergens || []);
  const allergens = Array.from(new Set([...profileAllergens, ...extraAllergens]));

  const maxSpice = extra?.max_spice;
  const budgetHardPaise = extra?.budget_max_inr ? toPaise(extra.budget_max_inr) : undefined;

  return {
    dietRank,
    allergens,
    maxSpice,
    budgetHardPaise,
  };
}
