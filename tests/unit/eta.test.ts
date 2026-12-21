import { describe, it, expect } from 'vitest';
import { calculateEtaMinutes } from '@/domain/eta';

describe('ETA Calculation', () => {
  it('calculates distance and ETA correctly', () => {
    // Bangalore coordinates: Residency Road (12.9716, 77.5946) to Indiranagar (12.9784, 77.6408)
    const res = calculateEtaMinutes(12.9716, 77.5946, 12.9784, 77.6408, 20);
    expect(res.distanceKm).toBeGreaterThan(0);
    expect(res.etaMinutes).toBeGreaterThanOrEqual(20);
  });
});
