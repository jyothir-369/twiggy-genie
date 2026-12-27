import { describe, it, expect } from 'vitest';
import { evaluateDish, assertCartSafe } from '@/guardrails/index';

describe('Gate 5 Allergen Metadata Fix & Regression Unit Suite', () => {
  const restaurant: any = { acceptingOrders: true, opensMin: null, closesMin: null };

  it('1. User with declared allergies and missing metadata produces ALLERGEN_UNKNOWN', () => {
    const dish = {
      isAvailable: true,
      dietRank: 1,
      allergens: [],
      // allergensKnown undefined
      scanText: 'unknown dish',
      spiceLevel: 1,
    };
    const constraints = { dietRank: 1 as const, allergens: ['peanut'] };
    const violations = evaluateDish(dish, restaurant, constraints, new Date());
    expect(violations.some(v => v.code === 'ALLERGEN_UNKNOWN')).toBe(true);
  });

  it('2. User with declared allergies and explicit false metadata produces ALLERGEN_UNKNOWN', () => {
    const dish = {
      isAvailable: true,
      dietRank: 1,
      allergens: [],
      allergensKnown: false,
      scanText: 'unknown dish',
      spiceLevel: 1,
    };
    const constraints = { dietRank: 1 as const, allergens: ['peanut'] };
    const violations = evaluateDish(dish, restaurant, constraints, new Date());
    expect(violations.some(v => v.code === 'ALLERGEN_UNKNOWN')).toBe(true);
  });

  it('3. User without declared allergies (empty allergen list) produces ALLERGEN_UNKNOWN when metadata is unverified (explicit false or missing)', () => {
    const dishMissing = {
      isAvailable: true,
      dietRank: 1,
      allergens: [],
      scanText: 'mystery dish',
      spiceLevel: 1,
    };
    const dishFalse = {
      isAvailable: true,
      dietRank: 1,
      allergens: [],
      allergensKnown: false,
      scanText: 'mystery dish',
      spiceLevel: 1,
    };
    const constraintsNoAllergens = { dietRank: 1 as const, allergens: [] };

    const violationsMissing = evaluateDish(dishMissing, restaurant, constraintsNoAllergens, new Date());
    expect(violationsMissing.some(v => v.code === 'ALLERGEN_UNKNOWN')).toBe(true);

    const violationsFalse = evaluateDish(dishFalse, restaurant, constraintsNoAllergens, new Date());
    expect(violationsFalse.some(v => v.code === 'ALLERGEN_UNKNOWN')).toBe(true);
  });

  it('4. Verified empty metadata (allergens: [], allergensKnown: true) is valid for users both with and without declared allergies', () => {
    const dishVerified = {
      isAvailable: true,
      dietRank: 1,
      allergens: [],
      allergensKnown: true,
      scanText: 'safe steamed rice',
      spiceLevel: 1,
    };
    const constraintsWithAllergens = { dietRank: 1 as const, allergens: ['peanut', 'dairy'] };
    const constraintsNoAllergens = { dietRank: 1 as const, allergens: [] };

    const violations1 = evaluateDish(dishVerified, restaurant, constraintsWithAllergens, new Date());
    expect(violations1.length).toBe(0);

    const violations2 = evaluateDish(dishVerified, restaurant, constraintsNoAllergens, new Date());
    expect(violations2.length).toBe(0);
  });

  it('5. Cart rejection (assertCartSafe) throws DomainError with ALLERGEN_UNKNOWN when unverified dish is added', () => {
    const unverifiedDish = {
      id: 'd_unverified',
      name: 'Unverified Soup',
      isAvailable: true,
      dietRank: 1,
      allergens: [],
      allergensKnown: false,
      scanText: 'soup',
      spiceLevel: 1,
    };
    const constraints = { dietRank: 1 as const, allergens: [] };

    expect(() => {
      assertCartSafe([{ dish: unverifiedDish, quantity: 1 }], restaurant, constraints, new Date());
    }).toThrowError(/ALLERGEN_UNKNOWN/);
  });
});
