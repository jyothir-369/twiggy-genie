import { describe, it, expect, vi } from 'vitest';
import { convertToModelMessages, simulateReadableStream } from 'ai';
import { runAgentTurn, normalizeUIMessage } from '@/agent/loop';
import { MockLanguageModelV3 } from 'ai/test';
import * as mcpClientModule from '@/agent/mcpClient';
import crypto from 'crypto';
import { loadOrCreateThread, saveThread } from '@/genie/state';

describe('AI SDK v7 UI Message to Model Message Conversion Regression Suite', () => {
  it('1. converts a fresh user message with parts into valid model message format', async () => {
    const uiMessages = [
      {
        id: 'msg_1',
        role: 'user' as const,
        parts: [{ type: 'text' as const, text: 'Show me veg meals under 300' }],
      },
    ];

    const modelMessages = await convertToModelMessages(uiMessages);
    expect(modelMessages).toBeDefined();
    expect(modelMessages).toHaveLength(1);
    expect(modelMessages[0].role).toBe('user');
    expect(Array.isArray(modelMessages[0].content)).toBe(true);
    expect((modelMessages[0].content as any)[0].text).toBe('Show me veg meals under 300');
  });

  it('2. converts restored assistant/user messages correctly (including legacy content)', async () => {
    const uiMessages = [
      { id: 'm1', role: 'user' as const, content: 'Hello' },
      { id: 'm2', role: 'assistant' as const, content: 'Hi there! How can I help you eat well today?' },
    ];

    const normalized = uiMessages.map(normalizeUIMessage);

    const modelMessages = await convertToModelMessages(normalized);
    expect(modelMessages).toHaveLength(2);
    expect(modelMessages[0].role).toBe('user');
    expect(modelMessages[1].role).toBe('assistant');
  });

  it('3. production onFinish persistence path exercises real stream execution and saves falsey tool outputs (false, 0, null) into thread history, surviving thread reload', async () => {
    const origKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

    const userId = crypto.randomUUID();
    const initialThread = await loadOrCreateThread(userId);
    const threadId = initialThread.id;

    const mockClient = {
      listTools: vi.fn().mockResolvedValue({ tools: [] }),
      close: vi.fn(),
    };
    vi.spyOn(mcpClientModule, 'createMcpClient').mockResolvedValue({
      client: mockClient as any,
      close: vi.fn(),
    });

    const modelOverride = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: '1' },
            { type: 'text-delta', id: '1', delta: 'Processing...' },
            { type: 'text-end', id: '1' },
            { type: 'tool-call', toolCallId: 'tc_false', toolName: 'false_tool', args: {} },
            { type: 'tool-result', toolCallId: 'tc_false', toolName: 'false_tool', result: false },
            { type: 'tool-call', toolCallId: 'tc_zero', toolName: 'zero_tool', args: {} },
            { type: 'tool-result', toolCallId: 'tc_zero', toolName: 'zero_tool', result: 0 },
            { type: 'tool-call', toolCallId: 'tc_null', toolName: 'null_tool', args: {} },
            { type: 'tool-result', toolCallId: 'tc_null', toolName: 'null_tool', result: null },
            { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 5 } },
          ] as any,
        }),
      }),
    } as any);

    const agentRes = await runAgentTurn({
      userId,
      threadId,
      messages: [{ id: 'u1', role: 'user' as const, parts: [{ type: 'text' as const, text: 'Run falsey tool checks' }] }],
      modelOverride,
    });

    const resp = agentRes.toUIMessageStreamResponse();
    const reader = resp.body?.getReader();
    if (reader) {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    }

    const reloadedThread = await loadOrCreateThread(userId, threadId);
    expect(reloadedThread).toBeDefined();
    const assistantMsg = reloadedThread.messages.find((m: any) => m.role === 'assistant');
    expect(assistantMsg).toBeDefined();
    expect(assistantMsg.toolInvocations.length).toBeGreaterThanOrEqual(3);

    const resFalse = assistantMsg.toolInvocations.find((inv: any) => inv.toolCallId === 'tc_false');
    const resZero = assistantMsg.toolInvocations.find((inv: any) => inv.toolCallId === 'tc_zero');
    const resNull = assistantMsg.toolInvocations.find((inv: any) => inv.toolCallId === 'tc_null');

    expect(resFalse).toBeDefined();
    expect(resFalse.result).toBe(false);
    expect(resZero).toBeDefined();
    expect(resZero.result).toBe(0);
    expect(resNull).toBeDefined();
    expect(resNull.result).toBeNull();

    process.env.GOOGLE_GENERATIVE_AI_API_KEY = origKey;
    vi.restoreAllMocks();
  });

  it('4. Gate trailing-message regression: starts from persisted awaiting_yes state, supplies history where latest user message contains "yes" in parts followed by a trailing assistant/tool message, verifies Gate processes the user message and reloaded state is granted', async () => {
    const origKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    delete process.env.GOOGLE_GENERATIVE_AI_API_KEY;

    const userId = crypto.randomUUID();
    const initialThread = await loadOrCreateThread(userId);
    const threadId = initialThread.id;

    const initialGateState = {
      stage: 'awaiting_yes',
      pending: { confirmationId: 'cnf_trailing_888', totalInr: 1500, requiresAcks: [] },
    };

    const initialHistory = [
      { id: 'u1', role: 'user' as const, parts: [{ type: 'text' as const, text: 'order paneer biryani' }] },
      { id: 'a1', role: 'assistant' as const, content: 'Please confirm preview.', toolInvocations: [{ toolCallId: 'tc_prev', toolName: 'preview_order', args: {}, state: 'result', result: { confirmation_id: 'cnf_trailing_888' } }] },
    ];

    await saveThread(threadId, initialGateState as any, initialHistory, 'exec-init');

    const incomingMessages = [
      ...initialHistory,
      { id: 'u2', role: 'user' as const, parts: [{ type: 'text' as const, text: 'yes' }] },
      { id: 'a_trailing', role: 'assistant' as const, content: 'Trailing audit message', toolInvocations: [{ toolCallId: 'tc_trail', toolName: 'track_order', args: {}, state: 'result', result: { status: 'pending' } }] },
    ];

    const mockClient = {
      listTools: vi.fn().mockResolvedValue({ tools: [] }),
      close: vi.fn(),
    };
    vi.spyOn(mcpClientModule, 'createMcpClient').mockResolvedValue({
      client: mockClient as any,
      close: vi.fn(),
    });

    const modelOverride = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'tool-call', toolCallId: 'tc_place', toolName: 'place_order', args: { confirmation_id: 'cnf_trailing_888' } },
            { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 5 } },
          ] as any,
        }),
      }),
    } as any);

    const agentRes = await runAgentTurn({
      userId,
      threadId,
      messages: incomingMessages,
      modelOverride,
      userProfile: { city: 'Bengaluru', diet: 'veg', outcome: 'order' },
    });

    const resp = agentRes.toUIMessageStreamResponse();
    const reader = resp.body?.getReader();
    if (reader) {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    }

    expect(agentRes).toBeDefined();
    expect(agentRes.threadId).toBe(threadId);

    const reloadedThread = await loadOrCreateThread(userId, threadId);
    expect(reloadedThread).toBeDefined();
    expect(reloadedThread.state.stage).toBe('granted');

    process.env.GOOGLE_GENERATIVE_AI_API_KEY = origKey;
    vi.restoreAllMocks();
  });
});
