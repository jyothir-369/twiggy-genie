import { describe, it, expect, vi, afterEach } from 'vitest';
import { POST as signupPost } from '@/app/api/auth/signup/route';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';

describe('Sign Up Integration Suite', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('successfully signs up a new user, creates user, cart, MCP token, and session cookie', async () => {
    const email = `signup-test-${crypto.randomUUID()}@example.com`;
    const password = 'securePassword123';
    const name = 'Test Signup User';
    const city = 'Bangalore';

    const req = new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, name, city, diet: 'veg', allergens: [], budget: 500 }),
    });

    const res = await signupPost(req);
    expect(res.status).toBe(200);

    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.user).toBeDefined();
    expect(json.user.email).toBe(email);
    expect(json.token).toBeDefined();

    // Check session cookie
    const setCookie = res.headers.get('set-cookie');
    expect(setCookie).toBeDefined();
    expect(setCookie).toContain('twiggy_session=');
    expect(setCookie).toContain('HttpOnly');

    // Verify user created in DB
    const userRes = await db.execute(sql`SELECT * FROM users WHERE email = ${email}`);
    const userRow = (userRes.rows ? userRes.rows[0] : (userRes[0] as any)) as any;
    expect(userRow).toBeDefined();
    expect(userRow.name).toBe(name);
    expect(userRow.city).toBe('Bengaluru'); // resolved from Bangalore

    // Verify cart created in DB
    const cartRes = await db.execute(sql`SELECT * FROM carts WHERE user_id = ${userRow.id}`);
    const cartRows = cartRes.rows || cartRes;
    expect(cartRows.length).toBe(1);

    // Verify MCP token created in DB
    const tokenRes = await db.execute(sql`SELECT * FROM api_tokens WHERE user_id = ${userRow.id} AND kind = 'mcp'`);
    const tokenRows = tokenRes.rows || tokenRes;
    expect(tokenRows.length).toBe(1);
  });

  it('rejects duplicate email registration with 400 VALIDATION error', async () => {
    const email = `duplicate-${crypto.randomUUID()}@example.com`;
    const payload = { email, password: 'password123', name: 'User 1', city: 'Mumbai' };

    const req1 = new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const res1 = await signupPost(req1);
    expect(res1.status).toBe(200);

    const req2 = new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const res2 = await signupPost(req2);
    expect(res2.status).toBe(400);

    const json2 = await res2.json();
    expect(json2.error.code).toBe('VALIDATION');
    expect(json2.error.message).toContain('Email already registered');
  });

  it('rejects invalid input (short password or invalid email)', async () => {
    const req = new Request('http://localhost:3000/api/auth/signup', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'notanemail', password: '123', city: 'Delhi' }),
    });

    const res = await signupPost(req);
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.error).toBeDefined();
  });

  it('ensures transaction rolls back if an error occurs after user insertion', async () => {
    const email = `rollback-${crypto.randomUUID()}@example.com`;
    const password = 'securePassword123';
    const name = 'Rollback User';
    const city = 'Bangalore';

    const originalTransaction = db.transaction.bind(db);
    vi.spyOn(db, 'transaction').mockImplementation(async (callback: any) => {
      return originalTransaction(async (tx: any) => {
        const originalInsert = tx.insert.bind(tx);
        let insertCount = 0;
        vi.spyOn(tx, 'insert').mockImplementation((table: any, values: any) => {
          insertCount++;
          const insertQuery = originalInsert(table);
          if (insertCount >= 2) {
            // Trigger database constraint error (e.g. passing null to userId which is NOT NULL)
            return originalInsert(table).values({ ...(Array.isArray(values) ? values[0] : values), userId: null });
          }
          return insertQuery.values(values);
        });
        return callback(tx);
      });
    });

    try {
      const req = new Request('http://localhost:3000/api/auth/signup', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email, password, name, city, diet: 'veg', allergens: [], budget: 500 }),
      });

      const res = await signupPost(req);
      expect(res.status).toBe(400);
    } finally {
      // Assert that user, cart, and MCP-token records are all absent after rollback
      const userRes = await db.execute(sql`SELECT * FROM users WHERE email = ${email}`);
      expect((userRes.rows || userRes).length).toBe(0);

      const cartRes = await db.execute(sql`SELECT c.* FROM carts c JOIN users u ON u.email = ${email} WHERE c.user_id = u.id`);
      expect((cartRes.rows || cartRes).length).toBe(0);

      const tokenRes = await db.execute(sql`SELECT t.* FROM api_tokens t JOIN users u ON u.email = ${email} WHERE t.user_id = u.id`);
      expect((tokenRes.rows || tokenRes).length).toBe(0);
    }
  });
});
