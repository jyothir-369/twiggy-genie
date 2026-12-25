import { restaurants } from '@/db/schema';
import { Constraints } from './constraints';
import { dietAllows } from './diet';
import { allergenViolations, Violation, aliasesFor } from './allergens';
import { isRestaurantOpen } from '@/domain/hours';
import { DomainError, ErrorCode } from '@/lib/errors';
import { sql } from 'drizzle-orm';

export type RestaurantRow = typeof restaurants.$inferSelect;

export function evaluateDish(
  d: any,
  r: any,
  c: Constraints,
  at: Date
): { code: ErrorCode; allergen?: string; dishRank?: number }[] {
  const isAvailable = d.isAvailable ?? d.is_available ?? true;
  const dietRank = d.dietRank ?? d.diet_rank ?? 3;
  const spiceLevel = d.spiceLevel ?? d.spice_level ?? 0;
  const allergensKnown = d.allergensKnown ?? d.allergens_known ?? false;
  const scanText = d.scanText ?? d.scan_text ?? '';
  const allergens = d.allergens ?? [];
  const injectionFlagged = d.injectionFlagged ?? d.injection_flagged ?? false;

  const v: { code: ErrorCode; allergen?: string; dishRank?: number }[] = [];
  if (!isAvailable || injectionFlagged) {
    v.push({ code: 'DISH_UNAVAILABLE' });
  }
  if (!dietAllows(dietRank, c.dietRank)) {
    v.push({ code: 'DIET_VIOLATION', dishRank: dietRank });
  }
  const allergenViols = allergenViolations({ allergens, allergensKnown, scanText }, c?.allergens || []);
  for (const av of allergenViols) {
    if (av.code === 'ALLERGEN_UNKNOWN') {
      v.push({ code: 'ALLERGEN_UNKNOWN' });
    } else {
      v.push({ code: 'ALLERGEN_VIOLATION', allergen: av.allergen });
    }
  }
  if (c?.maxSpice !== undefined && spiceLevel > c.maxSpice) {
    v.push({ code: 'SPICE_EXCEEDED' });
  }
  if (!isRestaurantOpen(r, at)) {
    v.push({ code: 'RESTAURANT_CLOSED' });
  }
  return v;
}

export function assertCartSafe(lines: { dish: any; quantity: number }[], r: RestaurantRow, c: Constraints, at: Date) {
  for (const line of lines) {
    const violations = evaluateDish(line.dish, r, c, at);
    if (violations.length > 0) {
      const primary = violations[0];
      throw new DomainError(
        primary.code,
        `Dish "${line.dish.name ?? line.dish.name}" failed safety check: ${primary.code}`,
        `Please remove unsafe items from cart.`
      );
    }
  }
}

export function dishSafeSql(c: Constraints) {
  const maxDiet = c?.dietRank ?? 3;
  const allergenList = c?.allergens || [];
  if (allergenList.length === 0) {
    return sql`diet_rank <= ${maxDiet} AND allergens_known`;
  }
  const allTerms = allergenList.flatMap(a => aliasesFor(a));
  const regexPattern = allTerms.length > 0 ? allTerms.map(t => `\\b${t}\\b`).join('|') : '^$';

  return sql`diet_rank <= ${maxDiet} AND allergens_known AND NOT (allergens ?| ${allergenList}::text[]) AND NOT (scan_text ~* ${regexPattern})`;
}
