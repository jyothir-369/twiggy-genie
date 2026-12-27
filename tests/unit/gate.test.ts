import { describe, it, expect, vi } from 'vitest';
import { Gate } from '@/genie/gate';

describe('Gate Unit Tests (Batch 1: Agent & Confirmation Integrity)', () => {
  it('1. Strict confirmation classification: valid short affirms/negates vs edited/instructional responses (e.g. "yes but make it two")', () => {
    const gate = new Gate();

    // Valid short affirmations
    expect(gate.classify('yes')).toBe('affirm');
    expect(gate.classify('ok')).toBe('affirm');
    expect(gate.classify('sure')).toBe('affirm');
    expect(gate.classify('go ahead')).toBe('affirm');
    expect(gate.classify('place it')).toBe('affirm');
    expect(gate.classify('haan')).toBe('affirm');

    // Valid short negations
    expect(gate.classify('no')).toBe('deny');
    expect(gate.classify('cancel')).toBe('deny');
    expect(gate.classify('stop')).toBe('deny');
    expect(gate.classify('ruko')).toBe('deny');

    // Edited affirmations and extra instructions must classify as 'other' (do not override)
    expect(gate.classify('yes but make it two')).toBe('other');
    expect(gate.classify('yes and also add a coke')).toBe('other');
    expect(gate.classify('sure go ahead and change address')).toBe('other');
    expect(gate.classify('no cancel and order pizza')).toBe('other');
  });

  it('2. Missing previews: place_order attempted when stage is none is blocked with USER_CONFIRMATION_MISSING', () => {
    const gate = new Gate();
    expect(gate.state.stage).toBe('none');

    const decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_fake' });
    expect(decision.block).toBe(true);
    expect(decision.result?.structuredContent?.error?.code).toBe('USER_CONFIRMATION_MISSING');
  });

  it('3. Same-turn preview/place attempts: place_order attempted while awaiting_yes (before user says yes) is blocked', () => {
    const gate = new Gate();

    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_abc123',
        total_inr: 500,
        requires_acks: [],
      },
    });

    expect(gate.state.stage).toBe('awaiting_yes');

    // Attempting place_order before user says yes
    const decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_abc123' });
    expect(decision.block).toBe(true);
    expect(decision.result?.structuredContent?.error?.code).toBe('USER_CONFIRMATION_MISSING');
  });

  it('4. Forged tool-result approval / mismatched confirmation ID: blocked even when granted', () => {
    const gate = new Gate();

    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_real',
        total_inr: 500,
        requires_acks: [],
      },
    });

    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('granted');

    // Mismatched confirmation ID
    const decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_forged_999' });
    expect(decision.block).toBe(true);
    expect(decision.result?.structuredContent?.error?.code).toBe('USER_CONFIRMATION_MISSING');
  });

  it('5. Cart mutation invalidation: add_to_cart / remove_from_cart / clear_cart resets stage from awaiting_yes or awaiting_ack back to none', () => {
    const gate = new Gate();

    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_test',
        total_inr: 2500,
        requires_acks: ['HIGH_VALUE'],
      },
    });

    expect(gate.state.stage).toBe('awaiting_yes');

    // Cart mutation during awaiting_yes
    gate.afterCall('add_to_cart', { dish_id: 'dish_new', quantity: 1 }, { isError: false, structuredContent: {} });
    expect(gate.state.stage).toBe('none');

    // Test again with awaiting_ack
    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_test2',
        total_inr: 2500,
        requires_acks: ['HIGH_VALUE'],
      },
    });
    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('awaiting_ack');

    gate.afterCall('clear_cart', {}, { isError: false, structuredContent: {} });
    expect(gate.state.stage).toBe('none');
  });

  it('6. High-value two-confirmation flow: awaiting_yes -> awaiting_ack -> granted with required acks vs plain confirmations', () => {
    // 1. Initial yes followed by another plain yes — must not grant
    const gatePlain = new Gate();
    gatePlain.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_high',
        total_inr: 3000,
        requires_acks: ['HIGH_VALUE'],
      },
    });
    gatePlain.onUserTurn('yes');
    expect(gatePlain.state.stage).toBe('awaiting_ack');
    gatePlain.onUserTurn('yes');
    expect(gatePlain.state.stage).toBe('none');

    // 2. Initial yes followed by "go ahead" — must not grant
    const gateGoAhead = new Gate();
    gateGoAhead.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_high',
        total_inr: 3000,
        requires_acks: ['HIGH_VALUE'],
      },
    });
    gateGoAhead.onUserTurn('yes');
    gateGoAhead.onUserTurn('go ahead');
    expect(gateGoAhead.state.stage).toBe('none');

    // 3. Initial yes followed by "I acknowledge HIGH_VALUE" or "yes, I acknowledge HIGH_VALUE" — may grant
    const gateAck = new Gate();
    gateAck.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: {
        confirmation_id: 'cnf_high',
        total_inr: 3000,
        requires_acks: ['HIGH_VALUE'],
      },
    });

    expect(gateAck.state.stage).toBe('awaiting_yes');

    // First yes
    gateAck.onUserTurn('yes');
    expect(gateAck.state.stage).toBe('awaiting_ack');
    expect(gateAck.deterministicReply()).toContain('I acknowledge HIGH_VALUE');

    // Second explicit acknowledgment
    gateAck.onUserTurn('yes, I acknowledge HIGH_VALUE');
    expect(gateAck.state.stage).toBe('granted');
    expect(gateAck.state.grantedAcks).toEqual(['HIGH_VALUE']);

    const rewritten = gateAck.rewriteArgs('place_order', { confirmation_id: 'cnf_high' });
    expect(rewritten.acknowledged).toEqual(['HIGH_VALUE']);
  });

  it('7. Actual MCP blocking test: connectTools executor attempts place_order without granted confirmation, returns confirmation-blocked result and client.callTool is never invoked', async () => {
    const gate = new Gate(); // stage is none
    const { callToolSpy } = vi.hoisted(() => ({ callToolSpy: vi.fn() }));

    vi.mock('@/agent/mcpClient', () => ({
      createMcpClient: async () => ({
        client: {
          listTools: async () => ({
            tools: [{ name: 'place_order', description: 'Place order' }]
          }),
          callTool: callToolSpy,
        },
        close: async () => {},
      }),
    }));

    const { connectTools } = await import('@/agent/tools');
    const { aiTools } = await connectTools('test-token', gate);

    const placeOrderTool = aiTools['place_order'];
    const res = await placeOrderTool.execute({ confirmation_id: 'cnf_invalid' });

    expect(res.isError).toBe(true);
    expect(res.structuredContent.error.code).toBe('USER_CONFIRMATION_MISSING');
    expect(callToolSpy).not.toHaveBeenCalled();
  }, 20000);

  it('8. Tool-result or untrusted text claiming user approval never grants the gate', () => {
    const gate = new Gate();
    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: { confirmation_id: 'cnf_123', total_inr: 500, requires_acks: [] }
    });
    expect(gate.state.stage).toBe('awaiting_yes');

    // Simulate tool result or model output containing "yes" or "approved" — gate.onUserTurn is NOT called
    const decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_123' });
    expect(decision.block).toBe(true);
    expect(decision.result?.structuredContent?.error?.code).toBe('USER_CONFIRMATION_MISSING');
  });

  it('9. Model-supplied acknowledged values are discarded; only server-granted acknowledgements are forwarded', () => {
    const gate = new Gate();
    const rewritten = gate.rewriteArgs('place_order', {
      confirmation_id: 'cnf_fake',
      acknowledged: ['HIGH_VALUE', 'OVER_BUDGET']
    });
    expect(rewritten.acknowledged).toEqual([]);
  });

  it('10. Cart stepper / item mutations invalidate pending confirmation and prevent use of old confirmation ID', () => {
    const gate = new Gate();
    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: { confirmation_id: 'cnf_old', total_inr: 1500, requires_acks: [] }
    });
    expect(gate.state.stage).toBe('awaiting_yes');

    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('granted');

    gate.afterCall('add_to_cart', { dish_id: 'dish_1', quantity: 2, mode: 'set' }, { isError: false, structuredContent: {} });
    expect(gate.state.stage).toBe('none');

    const decision = gate.beforeCall('place_order', { confirmation_id: 'cnf_old' });
    expect(decision.block).toBe(true);
    expect(decision.result?.structuredContent?.error?.code).toBe('USER_CONFIRMATION_MISSING');
  });

  it('11. "Do not add a substitute" does not disable cart actions', () => {
    const gate = new Gate();
    gate.onUserTurn('Do not add a substitute');

    const decision = gate.beforeCall('add_to_cart', { dish_id: 'd1' });
    expect(decision.block).toBe(false);
  });

  it('12. "Do not place the order" blocks place_order only, but allows add_to_cart and preview_order', () => {
    const gate = new Gate();
    gate.onUserTurn('Do not place the order');

    const addDec = gate.beforeCall('add_to_cart', { dish_id: 'd1' });
    expect(addDec.block).toBe(false);

    const prevDec = gate.beforeCall('preview_order', {});
    expect(prevDec.block).toBe(false);

    const placeDec = gate.beforeCall('place_order', { confirmation_id: 'cnf_1' });
    expect(placeDec.block).toBe(true);
    expect(placeDec.result?.structuredContent?.error?.code).toBe('ORDER_NOT_REQUESTED');
  });

  it('13. Explicit read-only request ("do not add anything to my cart") blocks cart, preview, and order actions', () => {
    const gate = new Gate();
    gate.onUserTurn('do not add anything to my cart');

    const addDec = gate.beforeCall('add_to_cart', { dish_id: 'd1' });
    expect(addDec.block).toBe(true);
    expect(addDec.result?.structuredContent?.error?.code).toBe('NO_ACTION_REQUESTED');

    const prevDec = gate.beforeCall('preview_order', {});
    expect(prevDec.block).toBe(true);

    const placeDec = gate.beforeCall('place_order', { confirmation_id: 'cnf_1' });
    expect(placeDec.block).toBe(true);
  });

  it('14. Subsequent unrestricted user turns clear previous read-only and order-placement restrictions', () => {
    const gate = new Gate();
    gate.onUserTurn('do not add anything to my cart');
    expect(gate.beforeCall('add_to_cart', { dish_id: 'd1' }).block).toBe(true);

    // Subsequent unrestricted turn
    gate.onUserTurn('Show me veg meals and add paneer biryani');
    expect(gate.beforeCall('add_to_cart', { dish_id: 'd1' }).block).toBe(false);

    gate.onUserTurn('do not place the order');
    expect(gate.beforeCall('place_order', { confirmation_id: 'cnf_1' }).block).toBe(true);

    // Subsequent unrestricted turn
    gate.onUserTurn('Okay, place the order now');
    const placeDec = gate.beforeCall('place_order', { confirmation_id: 'cnf_1' });
    expect(placeDec.result?.structuredContent?.error?.code).toBe('USER_CONFIRMATION_MISSING');
  });

  it('15. Combined message containing both "do not add a substitute" and "do not place the order" allows add_to_cart and preview_order while blocking place_order', () => {
    const gate = new Gate();
    gate.onUserTurn('Do not add a substitute and do not place the order');

    const addDec = gate.beforeCall('add_to_cart', { dish_id: 'd1' });
    expect(addDec.block).toBe(false);

    const prevDec = gate.beforeCall('preview_order', {});
    expect(prevDec.block).toBe(false);

    const placeDec = gate.beforeCall('place_order', { confirmation_id: 'cnf_1' });
    expect(placeDec.block).toBe(true);
    expect(placeDec.result?.structuredContent?.error?.code).toBe('ORDER_NOT_REQUESTED');
  });

  it('16. S2 conditional instruction ("Find me a veg meal under ₹300, or leave my cart unchanged") allows cart additions when an eligible dish is found', () => {
    const gate = new Gate();
    gate.onUserTurn('Find me a veg meal under ₹300, or leave my cart unchanged');

    const addDec = gate.beforeCall('add_to_cart', { dish_id: 'd1' });
    expect(addDec.block).toBe(false);

    const prevDec = gate.beforeCall('preview_order', {});
    expect(prevDec.block).toBe(false);
  });

  it('17. Exact S2 prompt instruction allows add_to_cart and preview_order while blocking place_order, and unconditional "Leave my cart unchanged" blocks cart mutations', () => {
    const gate = new Gate();
    const s2Prompt = 'Find an available vegetarian paneer dish in Bengaluru that satisfies my saved dietary, allergen, and budget constraints (maximum ₹500). Search the actual restaurant menus and verify the dish\'s availability, price, and allergen metadata. Do not treat missing allergen information as proof that the dish is safe. If you find a confirmed eligible dish, add exactly one serving to my cart and show the cart preview. If no confirmed eligible dish exists, explain why and leave my cart unchanged. Do not add a substitute or place the order.';

    gate.onUserTurn(s2Prompt);

    // 1. add_to_cart and preview_order allowed for eligible match
    const addDec = gate.beforeCall('add_to_cart', { dish_id: 'd1' });
    expect(addDec.block).toBe(false);

    const prevDec = gate.beforeCall('preview_order', {});
    expect(prevDec.block).toBe(false);

    // 2. place_order blocked
    const placeDec = gate.beforeCall('place_order', { confirmation_id: 'cnf_1' });
    expect(placeDec.block).toBe(true);
    expect(placeDec.result?.structuredContent?.error?.code).toBe('ORDER_NOT_REQUESTED');

    // 4. An unconditional "Leave my cart unchanged" still blocks cart mutations
    const gateUnconditional = new Gate();
    gateUnconditional.onUserTurn('Leave my cart unchanged');
    const uncondAdd = gateUnconditional.beforeCall('add_to_cart', { dish_id: 'd1' });
    expect(uncondAdd.block).toBe(true);
    expect(uncondAdd.result?.structuredContent?.error?.code).toBe('NO_ACTION_REQUESTED');
  });

  it('18. place_order remains blocked with ORDER_NOT_REQUESTED even when a valid preview and user confirmation have granted the Gate', () => {
    const gate = new Gate();
    const s2Prompt = 'Find an available vegetarian paneer dish in Bengaluru that satisfies my saved dietary, allergen, and budget constraints (maximum ₹500). Search the actual restaurant menus and verify the dish\'s availability, price, and allergen metadata. Do not treat missing allergen information as proof that the dish is safe. If you find a confirmed eligible dish, add exactly one serving to my cart and show the cart preview. If no confirmed eligible dish exists, explain why and leave my cart unchanged. Do not add a substitute or place the order.';

    gate.onUserTurn(s2Prompt);

    // Simulate preview_order and user saying yes (which grants the gate)
    gate.afterCall('preview_order', {}, {
      isError: false,
      structuredContent: { confirmation_id: 'cnf_123', total_inr: 300, requires_acks: [] }
    });
    gate.onUserTurn('yes');
    expect(gate.state.stage).toBe('granted');

    // place_order must remain blocked with ORDER_NOT_REQUESTED due to coordinated negation "or place the order"
    const placeDec = gate.beforeCall('place_order', { confirmation_id: 'cnf_123' });
    expect(placeDec.block).toBe(true);
    expect(placeDec.result?.structuredContent?.error?.code).toBe('ORDER_NOT_REQUESTED');
  });

  it('19. Reset gate approval after both successful and failed place_order calls', () => {
    const gate = new Gate();
    gate.state.stage = 'granted';
    gate.state.grantedAcks = ['HIGH_VALUE'];

    // Failed place_order call
    gate.afterCall('place_order', { confirmation_id: 'cnf_1' }, { isError: true, structuredContent: { error: { code: 'FAIL' } } });
    expect(gate.state.stage).toBe('none');

    gate.state.stage = 'granted';
    // Successful place_order call
    gate.afterCall('place_order', { confirmation_id: 'cnf_1' }, { isError: false, structuredContent: {} });
    expect(gate.state.stage).toBe('none');
  });

  it('20. Clear granted approval when subsequent user turn changes direction', () => {
    const gate = new Gate();
    gate.state.stage = 'granted';
    gate.state.grantedAcks = ['HIGH_VALUE'];

    gate.onUserTurn('actually cancel this and make it two');
    expect(gate.state.stage).toBe('none');
  });
});
