import { describe, it, expect } from 'vitest';
import { isRestaurantOpen } from '@/domain/hours';
import { clock } from '@/lib/clock';

describe('Restaurant Hours', () => {
  it('respects isOpenOverride', () => {
    expect(isRestaurantOpen({ opensMin: 0, closesMin: 1439, isOpenOverride: true })).toBe(true);
    expect(isRestaurantOpen({ opensMin: 0, closesMin: 1439, isOpenOverride: false })).toBe(false);
  });
});
