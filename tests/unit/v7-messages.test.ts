import { describe, it, expect, vi } from 'vitest';
import { convertToModelMessages } from 'ai';
import { getMessageParts, getToolInvocations, evaluateToolSideEffects } from '@/components/ChatPane';
import { Gate } from '@/genie/gate';
import { connectTools } from '@/agent/tools';
import * as mcpClientModule from '@/agent/mcpClient';

describe('AI SDK v7 Message & Tool Part Compatibility', () => {
  it('normalizes legacy content and preserves AI SDK v7 message parts through the production UI helper', () => {
    expect(getMessageParts({
      role: 'assistant',
      content: 'Legacy assistant response',
    })).toEqual([
      { type: 'text', text: 'Legacy assistant response' },
    ]);

    const v7Parts = [
      { type: 'reasoning', reasoning: 'Internal reasoning' },
      { type: 'text', text: 'Final answer text' },
    ];

    expect(getMessageParts({
      role: 'assistant',
      parts: v7Parts,
    })).toEqual(v7Parts);
  });
  it('handles namespaced tool parts with type: "tool-add_to_cart" (only type, toolCallId, state, input, output)', () => {
    const msg = {
      role: 'assistant',
      parts: [
        {
          type: 'tool-add_to_cart',
          toolCallId: 'tc_namespaced_only_1',
          state: 'output-available',
          input: { dish_id: 'D99' },
          output: { success: true },
        },
      ],
    };

    const invocations = getToolInvocations(msg);
    expect(invocations).toHaveLength(1);
    expect(invocations[0]).toMatchObject({
      toolCallId: 'tc_namespaced_only_1',
      toolName: 'add_to_cart',
      state: 'output-available',
      input: { dish_id: 'D99' },
      output: { success: true },
    });
  });

  it('does NOT trigger cart refresh for completed tool-search_restaurants, but does for add_to_cart', () => {
    const cartRefreshSpy = vi.fn();
    const orderPlaceSpy = vi.fn();
    const processed = new Set<string>();

    const searchMsg = {
      role: 'assistant',
      parts: [
        {
          type: 'tool-search_restaurants',
          toolCallId: 'tc_search_1',
          state: 'output-available',
          input: { city: 'Bengaluru' },
          output: { restaurants: [] },
        },
      ],
    };

    evaluateToolSideEffects([searchMsg], processed, cartRefreshSpy, orderPlaceSpy);
    expect(cartRefreshSpy).not.toHaveBeenCalled();

    const addToCartMsg = {
      role: 'assistant',
      parts: [
        {
          type: 'tool-add_to_cart',
          toolCallId: 'tc_cart_1',
          state: 'output-available',
          input: { dish_id: 'D1' },
          output: { success: true },
        },
      ],
    };

    evaluateToolSideEffects([addToCartMsg], processed, cartRefreshSpy, orderPlaceSpy);
    expect(cartRefreshSpy).toHaveBeenCalledTimes(1);
  });

  it('handles output-available completion state and triggers cart refresh exactly once per toolCallId', () => {
    const cartRefreshSpy = vi.fn();
    const orderPlaceSpy = vi.fn();
    const processed = new Set<string>();

    const msg = {
      role: 'assistant',
      parts: [
        {
          type: 'tool-add_to_cart',
          toolCallId: 'tc_output_avail_1',
          state: 'output-available',
          input: { dish_id: 'D2' },
          output: { cart: { items: [{ id: '1' }] } },
        },
      ],
    };

    // First evaluation
    evaluateToolSideEffects([msg], processed, cartRefreshSpy, orderPlaceSpy);
    expect(cartRefreshSpy).toHaveBeenCalledTimes(1);
    expect(processed.has('tc_output_avail_1')).toBe(true);

    // Second evaluation with same messages (should not trigger cart refresh again)
    evaluateToolSideEffects([msg], processed, cartRefreshSpy, orderPlaceSpy);
    expect(cartRefreshSpy).toHaveBeenCalledTimes(1);
  });

  it('triggers order-placement callback exactly once per order ID', () => {
    const cartRefreshSpy = vi.fn();
    const orderPlaceSpy = vi.fn();
    const processed = new Set<string>();

    const msg = {
      role: 'assistant',
      parts: [
        {
          type: 'tool-place_order',
          toolCallId: 'tc_place_v7_1',
          state: 'result',
          input: { confirmation_id: 'cnf_xyz' },
          output: { data: { order_id: 'ord_uuid_777' } },
        },
      ],
    };

    evaluateToolSideEffects([msg], processed, cartRefreshSpy, orderPlaceSpy);
    expect(orderPlaceSpy).toHaveBeenCalledWith('ord_uuid_777');
    expect(orderPlaceSpy).toHaveBeenCalledTimes(1);
    expect(processed.has('order_ord_uuid_777')).toBe(true);

    // Re-evaluate -> should not trigger order placement again
    evaluateToolSideEffects([msg], processed, cartRefreshSpy, orderPlaceSpy);
    expect(orderPlaceSpy).toHaveBeenCalledTimes(1);
  });

  it('blocks all three tools (add_to_cart, preview_order, place_order) during a no-action turn', () => {
    const gate = new Gate();
    gate.onUserTurn('Find veg restaurants in Bengaluru but do not add anything to my cart');
    expect(gate.state.noActionRequested).toBe(true);

    for (const toolName of ['add_to_cart', 'preview_order', 'place_order']) {
      const callResult = gate.beforeCall(toolName, { dish_id: 'D1', confirmation_id: 'cnf_123' });
      expect(callResult.block).toBe(true);
      expect(callResult.result?.structuredContent?.error?.code).toBe('NO_ACTION_REQUESTED');
    }
  });

  it('resets noActionRequested on a subsequent independent turn without no-action instruction', () => {
    const gate = new Gate();
    gate.onUserTurn('do not add anything to my cart');
    expect(gate.state.noActionRequested).toBe(true);
    expect(gate.beforeCall('add_to_cart', { dish_id: 'D1' }).block).toBe(true);

    // Subsequent independent turn
    gate.onUserTurn('Show me veg meals');
    expect(gate.state.noActionRequested).toBe(false);
    expect(gate.beforeCall('add_to_cart', { dish_id: 'D1' }).block).toBe(false);
  });

  it('retains legacy toolInvocations compatibility', () => {
    const legacyMsg = {
      role: 'assistant',
      content: 'Processing order cancellation',
      toolInvocations: [
        {
          toolCallId: 'tc_legacy_cancel_1',
          toolName: 'cancel_order',
          state: 'result',
          result: { success: true },
        },
      ],
    };

    const cartRefreshSpy = vi.fn();
    const orderPlaceSpy = vi.fn();
    const processed = new Set<string>();

    evaluateToolSideEffects([legacyMsg], processed, cartRefreshSpy, orderPlaceSpy);
    expect(cartRefreshSpy).toHaveBeenCalledTimes(1);
    expect(processed.has('tc_legacy_cancel_1')).toBe(true);
  });


  it('enforces duplicate-call guard with third-call threshold and independent-turn isolation', async () => {
    const mockClient = {
      listTools: vi.fn().mockResolvedValue({
        tools: [
          { name: 'search_restaurants', inputSchema: { type: 'object' }, description: 'Search' },
        ],
      }),
      callTool: vi.fn().mockResolvedValue({
        structuredContent: { restaurants: [] },
        content: [{ type: 'text', text: JSON.stringify({ restaurants: [] }) }],
      }),
      close: vi.fn(),
    };

    vi.spyOn(mcpClientModule, 'createMcpClient').mockResolvedValue({
      client: mockClient as any,
      close: vi.fn(),
    });

    const gate = new Gate();
    const token = 'test-token';
    const { aiTools, close } = await connectTools(token, gate);
    const searchTool = aiTools['search_restaurants'];

    const res1 = await searchTool.execute({ city: 'Bengaluru' });
    expect(res1.isError).toBeFalsy();

    const res2 = await searchTool.execute({ city: 'Bengaluru' });
    expect(res2.isError).toBe(true);
    expect(res2.error.code).toBe('REDUNDANT_TOOL_CALL');

    const res3 = await searchTool.execute({ city: 'Bengaluru' });
    expect(res3.isError).toBe(true);
    expect(res3.error.code).toBe('REDUNDANT_TOOL_CALL');

    await close();

    const { aiTools: aiTools2, close: close2 } = await connectTools(token, gate);
    const searchTool2 = aiTools2['search_restaurants'];
    const resNewTurn = await searchTool2.execute({ city: 'Bengaluru' });
    expect(resNewTurn.isError).toBeFalsy();
    await close2();

    vi.restoreAllMocks();
  });
});
