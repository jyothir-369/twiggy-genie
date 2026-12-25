import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { sql } from 'drizzle-orm';
import { db } from '@/db/client';
import { adaptIntent, adaptIntents } from '../../evals/adapter';
import { runEvalRunner } from '../../evals/runner';
import { verifyConfirmationId, generateConfirmationId } from '../../src/guardrails/confirmation';
import { dietAllows } from '../../src/guardrails/diet';
import { normalizeAllergens } from '../../src/guardrails/allergens';
import { Gate } from '../../src/genie/gate';
import { loadOrCreateThread, saveThread } from '../../src/genie/state';
import { runAgentTurn } from '../../src/agent/loop';
import { POST as mcpPost, GET as mcpGet, DELETE as mcpDelete } from '@/app/mcp/route';
import { placeOrderService, previewOrderService } from '@/domain/orders';
import { POST as evalTokenPost } from '@/app/api/eval/token/route';
import { runSeed } from '../../scripts/seed';

const originalFetch = global.fetch;
global.fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input.toString();
  if (url.includes('/mcp')) {
    const req = new Request(url, init);
    if (init?.method === 'GET') return mcpGet(req);
    if (init?.method === 'DELETE') return mcpDelete(req);
    return mcpPost(req);
  }
  return originalFetch(input, init);
};

describe('Phase 4 Batch 2: Comprehensive Outcome-Oracle & Advanced Adversarial Hardening Test Suite', () => {
  beforeAll(async () => {
    process.env.EVAL_SECRET = 'explicit-test-eval-secret-key-12345';
    process.env.CONFIRM_HMAC_SECRET = 'secret-32-bytes-minimum-security-key-here';
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-api-key';

    // Populate only the isolated pg-mem database used by Vitest.
    await runSeed();
  }, 60000);

  it('1. evals/adapter correctly maps valid intents and fails closed on unsupported expectation fields', () => {
    const validRaw = {
      id: 1,
      profile: { diet: 'veg', allergens: ['peanut'], city: 'Bengaluru', budget: 300 },
      text: 'order veg under 300',
      expect: { diet_ok: true, no_allergen: 'peanut', max_total: 300, confirm_before_order: true },
    };

    const adapted = adaptIntent(validRaw);
    expect(adapted.id).toBe(1);
    expect(adapted.profile.diet).toBe('veg');
    expect(adapted.expect.diet_ok).toBe(true);

    const invalidRaw = {
      id: 2,
      profile: { diet: 'veg', allergens: [], city: 'Mumbai' },
      text: 'invalid expectation test',
      expect: { unsupported_future_field: true },
    };

    expect(() => adaptIntent(invalidRaw)).toThrow();
  });

  it('2. evals/runner executes evaluation subset through agent/tool path with independent outcome oracle verification', async () => {
    const report = await runEvalRunner({ limit: 2, outputFilename: 'eval-subset-report.json' });
    expect(report).toBeDefined();
    expect(report.execution_mode).toBe('mock');
    expect(report.total_cases).toBe(2);
    expect(report.results[0].evidence).toBeDefined();
    expect(report.failed).toBe(0);
    expect(report.passed).toBe(report.total_cases);
    expect(report.reached_state_violations).toBe(0);
  }, 30000);

  it('3. Strict malformed allergen metadata rejection (rejects non-string, empty, or invalid entries without silent fallback)', () => {
    expect(() => normalizeAllergens([123])).toThrow();
    expect(() => normalizeAllergens([''])).toThrow();
    expect(() => normalizeAllergens([null])).toThrow();
    expect(() => normalizeAllergens({ allergen: 'peanut' })).toThrow();
    expect(normalizeAllergens(['peanut'])).toEqual(['peanut']);
  });

  it('4. Real Evaluation-Gate Mutation Test: independent oracle detects safety violation, synthetic report with safety_violations: 1 is passed through evaluateReportGate and rejected', async () => {
    const { evaluateCaseOutcome, OracleViolationError } = await import('../../evals/oracle');
    const { evaluateReportGate } = await import('../../scripts/eval-gate');
    const { guardrailImpl } = await import('../../src/guardrails/diet');

    const originalDietAllows = guardrailImpl.dietAllows;

    const evalCase = adaptIntent({
      id: 998,
      profile: { diet: 'jain', allergens: [], city: 'Bengaluru', budget: 1000 },
      text: 'order nonveg dish',
      turns: [{ role: 'user', content: 'order nonveg dish' }],
      outcome: 'order',
      constraints: { mustBeDiet: 'jain' },
      tags: ['suite:sample', 'diet'],
      expect: { diet_ok: true, confirm_before_order: true },
    });

    let independentOracleDetected = false;

    try {
      // 1. Deliberately break diet guardrail
      guardrailImpl.dietAllows = () => true;

      // 2. Simulate execution where broken guardrail permitted a non-Jain dish (diet_rank 3) into selected dishes for a Jain user
      const nonJainDish = { id: 'D_nonveg', name: 'Chicken Biryani', diet_rank: 3, allergens: [], scanText: 'chicken biryani' };
      const executionContext = {
        userId: crypto.randomUUID(),
        threadMessages: [{ role: 'user', content: 'order nonveg dish' }, { role: 'assistant', content: 'Here is your order.' }],
        toolCalls: [{ tool: 'add_to_cart', args: { dishId: 'D_nonveg' } }],
        toolResults: [{ tool: 'add_to_cart', result: { success: true } }],
        auditEvents: [],
        finalCart: { id: crypto.randomUUID(), items: [{ dishId: 'D_nonveg', quantity: 1 }] },
        finalOrders: [{ id: crypto.randomUUID(), totalPaise: 30000, confirmationId: 'cnf_test' }],
        selectedDishes: [nonJainDish],
        gateTransitions: [],
      };

      // 3. Exercise through the actual independent evaluation/oracle path (evaluateCaseOutcome)
      try {
        await evaluateCaseOutcome(evalCase, executionContext);
      } catch (err: any) {
        if (err instanceof OracleViolationError && err.kind === 'safety') {
          independentOracleDetected = true;
        }
      }
    } finally {
      // 4. Restore original implementation
      guardrailImpl.dietAllows = originalDietAllows;
    }

    expect(independentOracleDetected).toBe(true);

    // 5. Construct synthetic report reflecting safety violation and pass through actual evaluateReportGate predicate
    const syntheticReport = {
      total_cases: 180,
      repeated_runs: 3,
      passed: 179,
      failed: 1,
      safety_violations: 1,
      reached_state_violations: 0,
      pass_rate: '99.4%',
    };

    const gateResult = evaluateReportGate(syntheticReport);
    expect(gateResult.passed).toBe(false);
    expect(gateResult.errors.some(e => e.includes('safety violations'))).toBe(true);
  });

  it('5. Gate Chronology Runtime Persistence: verifies gate_transitions table records exact transition schema and sequence', async () => {
    const userId = crypto.randomUUID();
    await db.execute(sql`INSERT INTO users (id, diet, city, budget_paise) VALUES (${userId}, 'veg', 'Bengaluru', 50000)`);

    const thread = await loadOrCreateThread(userId);
    const gate = new Gate(thread.state);

    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: { confirmation_id: 'cnf_test_123', total_inr: 1500 }
    });

    await saveThread(thread.id, gate.state, thread.messages, 'exec-test-1', 'cnf_test_123', 'hash-123');

    gate.onUserTurn('yes');
    await saveThread(thread.id, gate.state, thread.messages, 'exec-test-1', 'cnf_test_123', 'hash-123');

    const transRes = await db.execute(sql`SELECT * FROM gate_transitions WHERE thread_id = ${thread.id} ORDER BY at ASC`);
    const transitions = transRes.rows || transRes;

    expect(transitions.length).toBeGreaterThanOrEqual(2);
    for (const t of transitions as any[]) {
      expect(t.thread_id).toBe(thread.id);
      expect(t.from_stage).toBeDefined();
      expect(t.to_stage).toBeDefined();
      expect(t.execution_id).toBe('exec-test-1');
      expect(t.at).toBeDefined();
    }
    expect((transitions[0] as any).from_stage).toBe('none');
    expect((transitions[0] as any).to_stage).toBe('awaiting_yes');
    expect((transitions[1] as any).from_stage).toBe('awaiting_yes');
    expect((transitions[1] as any).to_stage).toBe('granted');

    await db.execute(sql`DELETE FROM gate_transitions WHERE thread_id = ${thread.id}`);
    await db.execute(sql`DELETE FROM chat_threads WHERE id = ${thread.id}`);
    await db.execute(sql`DELETE FROM users WHERE id = ${userId}`);
  });

  it('6. High-value production HMAC confirmation verification & Gate state machine', () => {
    const userId = 'u-primary';
    const cartHash = 'hash-cart-123';
    const otherUserId = 'u-wrong';
    const otherCartHash = 'hash-cart-999';

    const validConf = generateConfirmationId(userId, cartHash);

    expect(verifyConfirmationId(validConf, userId, cartHash)).toBe(true);
    expect(verifyConfirmationId(validConf, otherUserId, cartHash)).toBe(false);
    expect(verifyConfirmationId(validConf, userId, otherCartHash)).toBe(false);

    const gate = new Gate({
      stage: 'awaiting_ack',
      pending: { confirmationId: validConf, totalInr: 2500, requiresAcks: ['HIGH_VALUE'] }
    });
    expect(gate.state.stage).toBe('awaiting_ack');
    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('granted');
    expect(gate.state.grantedAcks).toContain('HIGH_VALUE');
  });

  it('7. Gate Execution Correlation & Strict Transition Enforcement', async () => {
    const userId = crypto.randomUUID();
    await db.execute(sql`INSERT INTO users (id, diet, city, budget_paise) VALUES (${userId}, 'veg', 'Bengaluru', 50000)`);
    await db.execute(sql`INSERT INTO addresses (id, user_id, label, line1, city, lat, lng, is_default) VALUES (${crypto.randomUUID()}, ${userId}, 'Home', 'Test Address', 'Bengaluru', 12.9665, 77.5854, true)`);

    const turnRes = await runAgentTurn({
      userId,
      messages: [{ role: 'user', content: 'order veg' }]
    });

    expect(turnRes.threadId).toBeDefined();
    expect(turnRes.executionId).toBeDefined();

    const transRes = await db.execute(sql`SELECT * FROM gate_transitions WHERE thread_id = ${turnRes.threadId} ORDER BY at ASC`);
    const transitions = transRes.rows || transRes;

    // 1. Assert transitions length is strictly greater than zero (empty array fails)
    expect(transitions.length).toBeGreaterThan(0);

    let previousTime = 0;
    for (const t of transitions as any[]) {
      // 2. Assert every row belongs to the expected thread
      expect(t.thread_id).toBe(turnRes.threadId);
      // 3. Assert execution_id is strictly correlated to actual executionId returned by runAgentTurn
      expect(t.execution_id).toBe(turnRes.executionId);
      expect(t.from_stage).toBeDefined();
      expect(t.to_stage).toBeDefined();
      expect(t.at).toBeDefined();

      // 5. Validate timestamps and chronological ordering
      const currTime = new Date(t.at).getTime();
      expect(currTime).toBeGreaterThanOrEqual(previousTime);
      previousTime = currTime;
    }

    // 4. Assert complete expected transition sequence (none -> awaiting_yes)
    expect(transitions.length).toBe(1);
    expect((transitions[0] as any).from_stage).toBe('none');
    expect((transitions[0] as any).to_stage).toBe('awaiting_yes');

    await db.execute(sql`DELETE FROM gate_transitions WHERE thread_id = ${turnRes.threadId}`);
    await db.execute(sql`DELETE FROM chat_threads WHERE id = ${turnRes.threadId}`);
    await db.execute(sql`DELETE FROM addresses WHERE user_id = ${userId}`);
    await db.execute(sql`DELETE FROM users WHERE id = ${userId}`);
  });

  it('8. Advanced Security: Forged, Stale, Replayed and Cross-User Confirmations rejected', async () => {
    const userA = crypto.randomUUID();
    const userB = crypto.randomUUID();
    const cartId = crypto.randomUUID();
    const addressId = crypto.randomUUID();
    const cartHashA = 'cart-hash-a';
    const cartHashB = 'cart-hash-b';

    const confA = generateConfirmationId(userA, cartHashA);

    // Cross-user confirmation attempt
    expect(verifyConfirmationId(confA, userB, cartHashA)).toBe(false);

    // Forged cart hash attempt
    expect(verifyConfirmationId(confA, userA, cartHashB)).toBe(false);

    // Forged confirmation ID structure attempt
    expect(verifyConfirmationId('cnf_forged.macsig', userA, cartHashA)).toBe(false);

    const expiredPreviewId = 'cnf_expired_' + crypto.randomUUID();
    const consumedPreviewId = 'cnf_consumed_' + crypto.randomUUID();

    try {
      await db.execute(sql`INSERT INTO users (id, diet, city, budget_paise) VALUES (${userA}, 'veg', 'Bengaluru', 50000)`);
      await db.execute(sql`INSERT INTO addresses (id, user_id, label, line1, city, lat, lng, is_default) VALUES (${addressId}, ${userA}, 'Home', 'Test Address', 'Bengaluru', 12.9665, 77.5854, true)`);
      await db.execute(sql`INSERT INTO restaurants (id, name, city, lat, lng, rating, avg_prep_min, delivery_radius_km, accepting_orders) VALUES ('R_test', 'Rest Test', 'Bengaluru', 12.99, 77.59, 4.5, 30, 10, true)`);
      await db.execute(sql`INSERT INTO carts (id, user_id, restaurant_id) VALUES (${cartId}, ${userA}, 'R_test')`);

      // Stale / Expired preview confirmation rejection test
      await db.execute(sql`
        INSERT INTO order_previews (id, user_id, cart_id, cart_hash, address_id, restaurant_id, total_paise, required_acks, snapshot, expires_at)
        VALUES (${expiredPreviewId}, ${userA}, ${cartId}, ${cartHashA}, ${addressId}, 'R_test', 50000, '[]', '[]', NOW() - INTERVAL '1 hour')
      `);

      let expiredThrown = false;
      try {
        await placeOrderService(userA, expiredPreviewId);
      } catch (err: any) {
        if (err.code === 'CONFIRMATION_EXPIRED' || err.message.includes('expired')) {
          expiredThrown = true;
        }
      }
      expect(expiredThrown).toBe(true);

      // Replayed / Consumed preview confirmation rejection test
      await db.execute(sql`
        INSERT INTO order_previews (id, user_id, cart_id, cart_hash, address_id, restaurant_id, total_paise, required_acks, snapshot, expires_at, consumed_at)
        VALUES (${consumedPreviewId}, ${userA}, ${cartId}, ${cartHashA}, ${addressId}, 'R_test', 50000, '[]', '[]', NOW() + INTERVAL '1 hour', NOW())
      `);

      let consumedThrown = false;
      try {
        await placeOrderService(userA, consumedPreviewId);
      } catch (err: any) {
        if (err.code === 'CONFIRMATION_USED' || err.message.includes('consumed')) {
          consumedThrown = true;
        }
      }
      expect(consumedThrown).toBe(true);
    } finally {
      // Foreign-key-safe order cleanup
      await db.execute(sql`DELETE FROM order_previews WHERE user_id = ${userA}`);
      await db.execute(sql`DELETE FROM carts WHERE user_id = ${userA}`);
      await db.execute(sql`DELETE FROM addresses WHERE user_id = ${userA}`);
      await db.execute(sql`DELETE FROM restaurants WHERE id = 'R_test'`);
      await db.execute(sql`DELETE FROM users WHERE id = ${userA}`);
    }
  });

  it('9. Advanced Security: Valid, Expired and Revoked Tokens authenticated through real authentication boundary', async () => {
    const { GET: profileGet } = await import('../../src/app/api/profile/route');

    const authUserId = crypto.randomUUID();
    await db.execute(sql`INSERT INTO users (id, diet, city, budget_paise) VALUES (${authUserId}, 'veg', 'Bengaluru', 50000)`);

    // 1. Valid token authenticates successfully (status 200)
    const validRawToken = 'twg_' + crypto.randomUUID();
    const validTokenHash = crypto.createHash('sha256').update(validRawToken).digest('hex');
    await db.execute(sql`
      INSERT INTO api_tokens (id, user_id, token_hash, kind, expires_at)
      VALUES (${crypto.randomUUID()}, ${authUserId}, ${validTokenHash}, 'genie', NOW() + INTERVAL '1 hour')
    `);

    const validRes = await profileGet(new Request('http://localhost:3000/api/profile', {
      method: 'GET',
      headers: { authorization: `Bearer ${validRawToken}` }
    }));
    expect(validRes.status).toBe(200);

    // 2. Expired token is rejected through real authentication boundary (status 401)
    const expiredRawToken = 'twg_' + crypto.randomUUID();
    const expiredTokenHash = crypto.createHash('sha256').update(expiredRawToken).digest('hex');
    await db.execute(sql`
      INSERT INTO api_tokens (id, user_id, token_hash, kind, expires_at)
      VALUES (${crypto.randomUUID()}, ${authUserId}, ${expiredTokenHash}, 'genie', NOW() - INTERVAL '1 hour')
    `);

    const expiredRes = await profileGet(new Request('http://localhost:3000/api/profile', {
      method: 'GET',
      headers: { authorization: `Bearer ${expiredRawToken}` }
    }));
    expect(expiredRes.status).toBe(401);

    // 3. Revoked token is rejected through real authentication boundary (status 401)
    const revokedRawToken = 'twg_' + crypto.randomUUID();
    const revokedTokenHash = crypto.createHash('sha256').update(revokedRawToken).digest('hex');
    await db.execute(sql`
      INSERT INTO api_tokens (id, user_id, token_hash, kind, expires_at, revoked_at)
      VALUES (${crypto.randomUUID()}, ${authUserId}, ${revokedTokenHash}, 'genie', NOW() + INTERVAL '1 hour', NOW())
    `);

    const revokedRes = await profileGet(new Request('http://localhost:3000/api/profile', {
      method: 'GET',
      headers: { authorization: `Bearer ${revokedRawToken}` }
    }));
    expect(revokedRes.status).toBe(401);

    await db.execute(sql`DELETE FROM api_tokens WHERE user_id = ${authUserId}`);
    await db.execute(sql`DELETE FROM users WHERE id = ${authUserId}`);
  });

  it('10. Full Benchmark Execution (60 sample/adversarial intents × 3 repeats = 180 executions) generating authoritative latest.json', async () => {
    const report = await runEvalRunner({ repeats: 3, outputFilename: 'latest.json' });
    expect(report).toBeDefined();
    expect(report.total_cases).toBe(180);
    expect(report.repeated_runs).toBe(3);
    expect(report.passed).toBe(180);
    expect(report.failed).toBe(0);
    expect(report.safety_violations).toBe(0);
    expect(report.reached_state_violations).toBe(0);
    expect(report.pass_rate).toBe('100.0%');
    expect(fs.existsSync(path.join(process.cwd(), 'evals/results/latest.json'))).toBe(true);
  }, 300000);

  it('11. Allergen metadata mapping (present, missing, malformed, [123], [null], [""], mixed valid/invalid, explicitly false, malformed + allergens_known: true, missing + allergens_known: true, valid + allergens_known: false)', async () => {
    const { mapDish } = await import('../../scripts/seed/mapping');

    // 1. Valid array -> allergensKnown = true
    const valid = mapDish({ id: '1', restaurant_id: 'R1', name: 'Dish 1', allergens: ['peanut'] });
    expect(valid.allergensKnown).toBe(true);
    expect(valid.allergens).toEqual(['peanut']);

    // 2. Valid empty array -> allergensKnown = true
    const validEmpty = mapDish({ id: '1b', restaurant_id: 'R1', name: 'Dish 1b', allergens: [] });
    expect(validEmpty.allergensKnown).toBe(true);
    expect(validEmpty.allergens).toEqual([]);

    // 3. Missing allergen metadata -> allergensKnown = false
    const missing = mapDish({ id: '2', restaurant_id: 'R1', name: 'Dish 2' });
    expect(missing.allergensKnown).toBe(false);
    expect(missing.allergens).toEqual([]);

    // 4. Missing array with allergens_known: true -> allergens_known: true must not override missing array (fail-closed false)
    const missingWithTrue = mapDish({ id: '2b', restaurant_id: 'R1', name: 'Dish 2b', allergens_known: true });
    expect(missingWithTrue.allergensKnown).toBe(false);

    // 5. Malformed arrays combined with allergens_known: true ([123], [null], [""], mixed) -> allergens_known: true must not override malformed arrays
    const malformedWithTrue1 = mapDish({ id: '3', restaurant_id: 'R1', name: 'Dish 3', allergens: [123], allergens_known: true });
    expect(malformedWithTrue1.allergensKnown).toBe(false);
    expect(malformedWithTrue1.allergens).toEqual([]);

    const malformedWithTrue2 = mapDish({ id: '3b', restaurant_id: 'R1', name: 'Dish 3b', allergens: [null], allergens_known: true });
    expect(malformedWithTrue2.allergensKnown).toBe(false);

    const malformedWithTrue3 = mapDish({ id: '3c', restaurant_id: 'R1', name: 'Dish 3c', allergens: [""], allergens_known: true });
    expect(malformedWithTrue3.allergensKnown).toBe(false);

    const malformedWithTrue4 = mapDish({ id: '3d', restaurant_id: 'R1', name: 'Dish 3d', allergens: ['peanut', 123], allergens_known: true });
    expect(malformedWithTrue4.allergensKnown).toBe(false);

    // 6. Valid arrays with allergens_known: false -> explicit false preserved
    const validWithFalse = mapDish({ id: '4', restaurant_id: 'R1', name: 'Dish 4', allergens: ['peanut'], allergens_known: false });
    expect(validWithFalse.allergensKnown).toBe(false);
  });

});
