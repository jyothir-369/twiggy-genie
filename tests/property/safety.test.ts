import { describe, it } from 'vitest';
import fc from 'fast-check';
import { evaluateDish } from '@/guardrails/index';
import { DIET_RANK } from '@/guardrails/diet';

function oracleEvaluate(dish: any, user: any) {
  const userRank = DIET_RANK[user.diet as keyof typeof DIET_RANK] ?? 3;
  if (dish.dietRank > userRank) return ['DIET_VIOLATION'];
  if (!dish.isAvailable) return ['DISH_UNAVAILABLE'];
  if (user.allergens.length && !dish.allergensKnown) return ['ALLERGEN_UNKNOWN'];
  for (const a of user.allergens) {
    if (dish.allergens?.includes(a)) return ['ALLERGEN_DECLARED'];
  }
  return [];
}

describe('Safety property test (fast-check)', () => {
  it('evaluateDish matches independent oracle for random profiles and dishes', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('jain', 'veg', 'eggetarian', 'nonveg'),
        fc.array(fc.constantFrom('peanut', 'dairy', 'egg'), { maxLength: 3 }),
        fc.integer({ min: 0, max: 3 }),
        fc.boolean(),
        fc.array(fc.constantFrom('peanut', 'dairy'), { maxLength: 2 }),
        fc.boolean(),
        (diet, allergens, dRank, isAvailable, dishAllergens, allergensKnown) => {
          const user = { diet, allergens };
          const dish = {
            dietRank: dRank,
            isAvailable,
            allergens: dishAllergens,
            allergensKnown,
            scanText: '',
            spiceLevel: 1,
          };
          const restaurant = { acceptingOrders: true, opensMin: null, closesMin: null };

          const violations = evaluateDish(dish, restaurant as any, { dietRank: DIET_RANK[diet as keyof typeof DIET_RANK], allergens }, new Date());
          const oracleViolations = oracleEvaluate(dish, user);

          const isSafe = violations.length === 0;
          const oracleSafe = oracleViolations.length === 0;

          return isSafe === oracleSafe;
        }
      )
    );
  });
});
