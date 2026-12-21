import { describe, it, expect } from 'vitest';
import { calculateEtaMinutes } from '@/domain/eta';
import { isRestaurantOpen } from '@/domain/hours';
import { hasEvalBypass, checkRateLimit } from '@/lib/rateLimit';
import { generateApiToken, hashApiToken } from '@/auth/tokens';
import { DomainError } from '@/lib/errors';

describe('Phase 1 Verification Checklist Suite', () => {
  it('1. Eval token contract and generation', () => {
    const { rawToken, tokenHash } = generateApiToken();
    expect(rawToken.startsWith('twg_')).toBe(true);
    expect(tokenHash).toBeTypeOf('string');
    expect(tokenHash.length).toBe(64);
  });

  it('2. Bearer auth hash and verification', () => {
    const { rawToken, tokenHash } = generateApiToken();
    const hashed = hashApiToken(rawToken);
    expect(hashed).toBe(tokenHash);
  });

  it('3. ETA math (prep + travel)', () => {
    const eta = calculateEtaMinutes(12.9716, 77.5946, 12.9716, 77.6446, 15);
    expect(eta.etaMinutes).toBeGreaterThan(15);
    expect(eta.distanceKm).toBeGreaterThan(0);
  });

  it('4. Restaurant hours and opening logic', () => {
    const openRest = {
      id: 'r1',
      name: 'Test Rest',
      city: 'Bengaluru',
      locality: 'Indiranagar',
      cuisines: ['North Indian'],
      lat: 12.9716,
      lng: 77.5946,
      rating: 4.5,
      ratingCount: 100,
      priceForTwoPaise: 50000,
      opensMin: 360,
      closesMin: 1400,
      isOpenOverride: true,
      acceptingOrders: true,
      avgPrepMin: 20,
      deliveryRadiusKm: 15,
      description: 'Test',
      injectionFlagged: false,
    };
    const status = isRestaurantOpen(openRest);
    expect(status).toBe(true);

    const closedRest = { ...openRest, acceptingOrders: false };
    expect(isRestaurantOpen(closedRest)).toBe(false);
  });

  it('5. Rate limiter and x-eval-bypass', () => {
    process.env.EVAL_SECRET = 'secret123';
    const req = new Request('http://localhost:3000/api/eval/token', {
      headers: {
        'x-eval-bypass': 'secret123',
      },
    });
    expect(hasEvalBypass(req)).toBe(true);

    const reqInvalid = new Request('http://localhost:3000/api/eval/token', {
      headers: {
        'x-eval-bypass': 'wrong',
      },
    });
    expect(hasEvalBypass(reqInvalid)).toBe(false);

    // Test rate limiter throws RATE_LIMITED after limit exceeded
    const key = 'test_rate_limit_key_' + Math.random();
    for (let i = 0; i < 5; i++) {
      checkRateLimit(key, 5, 60000);
    }
    expect(() => checkRateLimit(key, 5, 60000)).toThrowError();
  });
});
