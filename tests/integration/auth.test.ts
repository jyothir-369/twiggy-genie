import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from '@/auth/password';

describe('Auth Password Hashing', () => {
  it('hashes and verifies password correctly', async () => {
    const password = 'mySecretPassword123';
    const hashed = await hashPassword(password);
    expect(hashed).not.toBe(password);
    const isValid = await verifyPassword(hashed, password);
    expect(isValid).toBe(true);
    const isInvalid = await verifyPassword(hashed, 'wrongPassword');
    expect(isInvalid).toBe(false);
  });
});
