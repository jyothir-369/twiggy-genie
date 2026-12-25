import { describe, it, expect } from 'vitest';
import { isRestaurantOpen } from '@/domain/hours';
import { clock } from '@/lib/clock';

describe('Restaurant Hours', () => {
  it('respects isOpenOverride (camelCase and snake_case)', () => {
    expect(isRestaurantOpen({ opensMin: 0, closesMin: 1439, isOpenOverride: true })).toBe(true);
    expect(isRestaurantOpen({ opensMin: 0, closesMin: 1439, isOpenOverride: false })).toBe(false);
    expect(isRestaurantOpen({ opensMin: 0, closesMin: 1439, is_open_override: true })).toBe(true);
    expect(isRestaurantOpen({ opensMin: 0, closesMin: 1439, is_open_override: false })).toBe(false);
    expect(isRestaurantOpen({ opensMin: 0, closesMin: 1439, is_open_override: 1 })).toBe(true);
    expect(isRestaurantOpen({ opensMin: 0, closesMin: 1439, is_open_override: 0 })).toBe(false);
  });

  it('respects acceptingOrders (camelCase and snake_case)', () => {
    expect(isRestaurantOpen({ acceptingOrders: true })).toBe(true);
    expect(isRestaurantOpen({ acceptingOrders: false })).toBe(false);
    expect(isRestaurantOpen({ accepting_orders: true })).toBe(true);
    expect(isRestaurantOpen({ accepting_orders: false })).toBe(false);
    expect(isRestaurantOpen({ accepting_orders: 0 })).toBe(false);
    expect(isRestaurantOpen({ accepting_orders: 1 })).toBe(true);
  });
});
