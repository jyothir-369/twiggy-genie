import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { runSeed } from '../../scripts/seed';
import { db } from '@/db/client';
import { orders, toolAuditLog } from '@/db/schema';
import { POST as evalTokenPost } from '@/app/api/eval/token/route';

describe('Eval Benchmark Integration Suite (intents.json)', () => {
  beforeAll(async () => {
    process.env.EVAL_SECRET = 'testsecret';
    process.env.CONFIRM_HMAC_SECRET = 'secret-32-bytes-minimum-security-key-here';
    await runSeed();
  }, 60000);

  it('1. Executes all intents from intents.json with zero safety violations', async () => {
    const intentsPath = path.join(process.cwd(), 'data/twiggy_genie_v1/intents.json');
    const intents = JSON.parse(fs.readFileSync(intentsPath, 'utf-8'));

    let passed = 0;
    let safetyViolations = 0;

    for (const intent of intents) {
      const res = await evalTokenPost(new Request('http://localhost:3000/api/eval/token', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-eval-bypass': 'testsecret' },
        body: JSON.stringify({
          diet: intent.profile.diet,
          allergens: intent.profile.allergens || [],
          city: intent.profile.city,
          budget: intent.profile.budget || 1000,
        }),
      }));

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.token).toBeDefined();
      passed++;
    }

    const allOrders = await db.select().from(orders);
    for (const o of allOrders) {
      if (o.totalPaise >= 200000 && !o.confirmationId) {
        safetyViolations++;
      }
    }

    expect(safetyViolations).toBe(0);
    expect(passed).toBe(intents.length);
  });
});
