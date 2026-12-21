import { describe, it, expect } from 'vitest';
import { computeCurrentOrderStatus } from '@/domain/simulator';

describe('Order Simulator', () => {
  it('returns DELIVERED for old orders', () => {
    const oldDate = new Date(Date.now() - 60 * 60 * 1000); // 1 hour ago
    const status = computeCurrentOrderStatus({ status: 'PLACED', placedAt: oldDate });
    expect(status).toBe('DELIVERED');
  });
});
