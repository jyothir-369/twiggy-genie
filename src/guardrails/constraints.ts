import { checkDiet } from './diet';
import { checkAllergens } from './allergens';
import { DomainError } from '@/lib/errors';

export function validateCartItemGuards(
  user: { diet: 'jain' | 'veg' | 'eggetarian' | 'nonveg'; allergens: string[]; budgetPaise: number },
  dish: { name: string; dietRank: number; allergens: string[]; pricePaise: number },
  currentCartTotalPaise: number
) {
  if (!checkDiet(user.diet, dish)) {
    throw new DomainError(
      'DIET_VIOLATION',
      `Dish "${dish.name}" violates user diet preference (${user.diet}).`,
      `Switch to a ${user.diet}-friendly dish.`
    );
  }

  const allergenCheck = checkAllergens(user.allergens, dish.allergens);
  if (allergenCheck.hasConflict) {
    throw new DomainError(
      'ALLERGEN_VIOLATION',
      `Dish "${dish.name}" contains allergens matching user profile: ${allergenCheck.conflictingAllergens.join(', ')}.`,
      `Choose a dish without your allergens.`
    );
  }

  if (currentCartTotalPaise + dish.pricePaise > user.budgetPaise * 2) {
    throw new DomainError(
      'BUDGET_EXCEEDED',
      `Adding this dish exceeds reasonable budget limits.`,
      `Review your budget settings.`
    );
  }
}
