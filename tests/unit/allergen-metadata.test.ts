import { describe, it, expect } from 'vitest';
import { mapDish } from '../../scripts/seed/mapping';

describe('Allergen Metadata Trust & mapDish Unit Suite', () => {
  it('1. Defaults allergensKnown to false for empty array', () => {
    const raw = {
      id: 'd1',
      restaurant_id: 'r1',
      name: 'Paneer Soup',
      allergens: [],
    };
    const mapped = mapDish(raw);
    expect(mapped.allergens).toEqual([]);
    expect(mapped.allergensKnown).toBe(false);
  });

  it('2. Defaults allergensKnown to false for non-empty array without explicit trusted signal', () => {
    const raw = {
      id: 'd2',
      restaurant_id: 'r1',
      name: 'Peanut Salad',
      allergens: ['peanut', 'tree_nut'],
    };
    const mapped = mapDish(raw);
    expect(mapped.allergens).toEqual(['peanut', 'tree_nut']);
    expect(mapped.allergensKnown).toBe(false);
  });

  it('3. Handles missing allergens field (undefined/null)', () => {
    const rawMissing = {
      id: 'd3',
      restaurant_id: 'r1',
      name: 'Mystery Soup',
    };
    const mapped1 = mapDish(rawMissing);
    expect(mapped1.allergens).toEqual([]);
    expect(mapped1.allergensKnown).toBe(false);
  });

  it('4. Handles malformed allergen arrays/entries gracefully', () => {
    const rawMalformed = {
      id: 'd4',
      restaurant_id: 'r1',
      name: 'Bad Dish',
      allergens: ['', '   ', null, 123],
    };
    const mapped = mapDish(rawMalformed);
    expect(mapped.allergens).toEqual([]);
    expect(mapped.allergensKnown).toBe(false);
  });

  it('5. Sets allergensKnown to true only when explicitly trusted completeness signal is present with valid allergen array', () => {
    const rawTrusted = {
      id: 'd5',
      restaurant_id: 'r1',
      name: 'Verified Dairy Dish',
      allergens: ['dairy'],
      allergens_known: true,
    };
    const mapped = mapDish(rawTrusted);
    expect(mapped.allergens).toEqual(['dairy']);
    expect(mapped.allergensKnown).toBe(true);
  });

  it('6. Does not trust explicit signal if allergen array is invalid/empty or missing', () => {
    const rawFakeTrusted = {
      id: 'd6',
      restaurant_id: 'r1',
      name: 'Unverified Dish',
      allergens: [],
      allergens_known: true,
    };
    const mapped = mapDish(rawFakeTrusted);
    expect(mapped.allergens).toEqual([]);
    expect(mapped.allergensKnown).toBe(false);
  });
});
