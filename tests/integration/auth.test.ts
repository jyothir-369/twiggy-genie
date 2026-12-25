import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from '@/auth/password';
import { POST as signupPost } from '@/app/api/auth/signup/route';
import { POST as loginPost } from '@/app/api/auth/login/route';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';

describe('Auth Suite (Password & Login)', () => {
  it('hashes and verifies password correctly', async () => {
    const password = 'mySecretPassword123';
    const hashed = await hashPassword(password);
    expect(hashed).not.toBe(password);
    const isValid = await verifyPassword(hashed, password);
    expect(isValid).toBe(true);
    const isInvalid = await verifyPassword(hashed, 'wrongPassword');
    expect(isInvalid).toBe(false);
  });

  it('logs in successfully with valid credentials, correct cookie attributes, and creates no additional records', async () => {
    const email = `login-success-${crypto.randomUUID()}@example.com`;
    const password = 'validPassword123';
    const name = 'Login User';

    const signupReq = new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, name, city: 'Mumbai', diet: 'veg', allergens: [], budget: 500 }),
    });
    const signupRes = await signupPost(signupReq);
    expect(signupRes.status).toBe(200);
    const signupJson = await signupRes.json();
    const userId = signupJson.user.id;

    // Record user, cart, and MCP-token counts before login
    const usersBeforeRes = await db.execute(sql`SELECT count(*) FROM users WHERE id = ${userId}`);
    const cartsBeforeRes = await db.execute(sql`SELECT count(*) FROM carts WHERE user_id = ${userId}`);
    const tokensBeforeRes = await db.execute(sql`SELECT count(*) FROM api_tokens WHERE user_id = ${userId}`);

    const userCountBefore = Number((usersBeforeRes.rows ? usersBeforeRes.rows[0].count : (usersBeforeRes[0] as any).count));
    const cartCountBefore = Number((cartsBeforeRes.rows ? cartsBeforeRes.rows[0].count : (cartsBeforeRes[0] as any).count));
    const tokenCountBefore = Number((tokensBeforeRes.rows ? tokensBeforeRes.rows[0].count : (tokensBeforeRes[0] as any).count));

    expect(userCountBefore).toBe(1);
    expect(cartCountBefore).toBe(1);
    expect(tokenCountBefore).toBe(1);

    // Login
    const loginReq = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const loginRes = await loginPost(loginReq);
    expect(loginRes.status).toBe(200);

    const json = await loginRes.json();
    expect(json.success).toBe(true);
    expect(json.user.email).toBe(email);

    const setCookie = loginRes.headers.get('set-cookie');
    expect(setCookie).toBeDefined();
    expect(setCookie).not.toBeNull();
    if (setCookie) {
      expect(setCookie).toContain('twiggy_session=');
      expect(setCookie).toContain('HttpOnly');
      expect(setCookie.toLowerCase()).toContain('samesite=lax');
    }

    // Record counts after login and assert no additional records created
    const usersAfterRes = await db.execute(sql`SELECT count(*) FROM users WHERE id = ${userId}`);
    const cartsAfterRes = await db.execute(sql`SELECT count(*) FROM carts WHERE user_id = ${userId}`);
    const tokensAfterRes = await db.execute(sql`SELECT count(*) FROM api_tokens WHERE user_id = ${userId}`);

    const userCountAfter = Number((usersAfterRes.rows ? usersAfterRes.rows[0].count : (usersAfterRes[0] as any).count));
    const cartCountAfter = Number((cartsAfterRes.rows ? cartsAfterRes.rows[0].count : (cartsAfterRes[0] as any).count));
    const tokenCountAfter = Number((tokensAfterRes.rows ? tokensAfterRes.rows[0].count : (tokensAfterRes[0] as any).count));

    expect(userCountAfter).toBe(userCountBefore);
    expect(cartCountAfter).toBe(cartCountBefore);
    expect(tokenCountAfter).toBe(tokenCountBefore);
  });

  it('rejects login with invalid password with 401 UNAUTHENTICATED', async () => {
    const email = `login-badpass-${crypto.randomUUID()}@example.com`;
    const password = 'correctPassword123';

    await signupPost(new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, name: 'User', city: 'Delhi' }),
    }));

    const loginReq = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'wrongPassword' }),
    });
    const loginRes = await loginPost(loginReq);
    expect(loginRes.status).toBe(401);
    const json = await loginRes.json();
    expect(json.error.code).toBe('UNAUTHENTICATED');
    expect(json.error.message).toBe('Invalid email or password.');
  });

  it('rejects login with unknown email with 401 UNAUTHENTICATED', async () => {
    const loginReq = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'nonexistent@example.com', password: 'somePassword' }),
    });
    const loginRes = await loginPost(loginReq);
    expect(loginRes.status).toBe(401);
    const json = await loginRes.json();
    expect(json.error.code).toBe('UNAUTHENTICATED');
    expect(json.error.message).toBe('Invalid email or password.');
  });

  it('supports normalized email (case-insensitive & whitespace trimmed)', async () => {
    const baseEmail = `login-norm-${crypto.randomUUID()}@example.com`;
    const password = 'password123';

    const signupRes = await signupPost(new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: baseEmail, password, name: 'Norm User', city: 'Pune' }),
    }));
    expect(signupRes.status).toBe(200);

    const loginReq = new Request('http://localhost:3000/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: `   ${baseEmail.toUpperCase()}   `, password }),
    });
    const loginRes = await loginPost(loginReq);
    expect(loginRes.status).toBe(200);
    const json = await loginRes.json();
    expect(json.success).toBe(true);
  });

  it('enforces schema foreign key constraints and cascades defined in migration SQL', async () => {
    const userId = crypto.randomUUID();
    await db.execute(sql`INSERT INTO users (id, diet, city, budget_paise) VALUES (${userId}, 'veg', 'Bengaluru', 50000)`);
    const addrId = crypto.randomUUID();
    await db.execute(sql`INSERT INTO addresses (id, user_id, line1, city, lat, lng) VALUES (${addrId}, ${userId}, '123 Test St', 'Bengaluru', 12.9, 77.5)`);

    // Deleting user should cascade delete addresses
    await db.execute(sql`DELETE FROM users WHERE id = ${userId}`);
    const addrRes = await db.execute(sql`SELECT * FROM addresses WHERE id = ${addrId}`);
    expect((addrRes.rows || addrRes).length).toBe(0);
  });
});
