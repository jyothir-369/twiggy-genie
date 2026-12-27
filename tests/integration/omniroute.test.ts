import { describe, it, expect } from 'vitest';
import { getModel } from '@/agent/loop';

describe('OmniRoute & Provider Coverage Suite', () => {
  it('verifies deterministic provider selection for omniroute configuration', async () => {
    process.env.LLM_PROVIDER = 'omniroute';
    process.env.GENIE_MODEL = 'openrouter/openrouter/free';
    process.env.OMNIROUTE_API_KEY = 'test-omni-key';
    process.env.OMNIROUTE_BASE_URL = 'http://localhost:20128/v1';

    const model = getModel();
    expect(model).toBeDefined();
    expect(model.modelId).toBe('openrouter/openrouter/free');
  });

  it('OmniRoute live smoke test (opt-in via OMNIROUTE_LIVE_SMOKE=true)', async () => {
    if (process.env.OMNIROUTE_LIVE_SMOKE !== 'true') {
      console.log('Skipping OmniRoute live smoke test (OMNIROUTE_LIVE_SMOKE not enabled).');
      expect(true).toBe(true);
      return;
    }

    // Preflight connection check to localhost:20128
    let reachable = false;
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 2000);
      const res = await fetch('http://localhost:20128/v1/models', {
        signal: controller.signal,
      });
      clearTimeout(timeoutId);
      reachable = res.ok || res.status < 500;
    } catch {
      reachable = false;
    }

    if (!reachable) {
      throw new Error('OmniRoute live service at http://localhost:20128 is explicitly enabled but unavailable (connection refused or timed out).');
    }

    expect(reachable).toBe(true);
  });
});
