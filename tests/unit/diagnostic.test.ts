import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { runAgentTurn } from '@/agent/loop';
import { createMcpClient } from '@/agent/mcpClient';
import { connectTools } from '@/agent/tools';
import { Gate } from '@/genie/gate';
import { loadOrCreateThread } from '@/genie/state';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import crypto from 'crypto';
import { MockLanguageModelV3 } from 'ai/test';

describe('Diagnostic Instrumentation & Timing Suite', () => {
  let allConsoleLogs: any[] = [];
  let logs: any[] = [];
  let consoleLogSpy: any, consoleErrorSpy: any, consoleWarnSpy: any;
  let origApiKey: string | undefined;

  beforeEach(() => {
    allConsoleLogs = [];
    logs = [];
    origApiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = 'test-api-key';

    consoleLogSpy = vi.spyOn(console, 'log').mockImplementation((...args) => {
      allConsoleLogs.push(args);
      if (args[0] === '[DIAGNOSTIC]') {
        try {
          logs.push(JSON.parse(args[1]));
        } catch {
          logs.push({ raw: args });
        }
      }
    });

    consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
      allConsoleLogs.push(args);
    });

    consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation((...args) => {
      allConsoleLogs.push(args);
    });
  });

  afterEach(() => {
    process.env.GOOGLE_GENERATIVE_AI_API_KEY = origApiKey;
    consoleLogSpy.mockRestore();
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
  });

  it('asserts zero completion events before consuming response body, and exactly one after normal completion', async () => {
    const userId = crypto.randomUUID();
    const messages = [{ role: 'user', content: 'Show me veg meals' }];

    const agentRes = await runAgentTurn({
      userId,
      messages,
      userProfile: { city: 'Bengaluru', diet: 'veg', outcome: 'ask' },
    });

    const resp = agentRes.toUIMessageStreamResponse();
    expect(resp).toBeDefined();

    // Assert zero completion events before consuming the response body
    let completeEvents = logs.filter(l => l.event === 'chat_request_complete');
    expect(completeEvents).toHaveLength(0);

    // Consume the response body stream
    const reader = resp.body?.getReader();
    if (reader) {
      while (true) {
        const { done } = await reader.read();
        if (done) break;
      }
    }

    // Assert exactly one completion event after normal completion
    completeEvents = logs.filter(l => l.event === 'chat_request_complete');
    expect(completeEvents).toHaveLength(1);
    expect(completeEvents[0].success).toBe(true);
    expect(typeof completeEvents[0].durationMs).toBe('number');
    expect(completeEvents[0].executionId).toBe(agentRes.executionId);
  });

  it('asserts exactly one unsuccessful event after cancellation', async () => {
    const userId = crypto.randomUUID();
    const messages = [{ role: 'user', content: 'Show me veg meals' }];

    const agentRes = await runAgentTurn({
      userId,
      messages,
      userProfile: { city: 'Bengaluru', diet: 'veg', outcome: 'ask' },
    });

    const resp = agentRes.toUIMessageStreamResponse();
    const reader = resp.body?.getReader();
    if (reader) {
      await reader.cancel('Client cancelled stream');
    }

    const completeEvents = logs.filter(l => l.event === 'chat_request_complete');
    expect(completeEvents).toHaveLength(1);
    expect(completeEvents[0].success).toBe(false);
    expect(completeEvents[0].executionId).toBe(agentRes.executionId);
  });

  it('exercises an error path and asserts exactly one unsuccessful event', async () => {
    const userId = crypto.randomUUID();
    const invalidMessages = null as any;

    let errorThrown = false;
    try {
      await runAgentTurn({
        userId,
        messages: invalidMessages,
      });
    } catch {
      errorThrown = true;
    }

    expect(errorThrown).toBe(true);
    const completeEvents = logs.filter(l => l.event === 'chat_request_complete');
    expect(completeEvents).toHaveLength(1);
    expect(completeEvents[0].success).toBe(false);
  });

  it('records MCP connection success, listTools failure, and tool-execution failure with safe classifications', async () => {
    const execId = 'exec-mcp-comprehensive';

    // 1. MCP Connection success test
    const mockConnectClient = {
      connect: vi.fn().mockResolvedValue(undefined),
      listTools: vi.fn().mockResolvedValue({ tools: [] }),
      close: vi.fn(),
    };
    const transportConnectSpy = vi.spyOn(Client.prototype, 'connect').mockResolvedValueOnce(undefined);

    const clientRes = await createMcpClient('bearer_token_safe_success', execId);
    expect(clientRes.client).toBeDefined();
    await clientRes.close();

    const connectSuccessEvent = logs.find(l => l.event === 'mcp_connect' && l.executionId === execId);
    expect(connectSuccessEvent).toBeDefined();
    expect(connectSuccessEvent.success).toBe(true);

    transportConnectSpy.mockRestore();

    // 2. listTools failure test (MCP_LIST_TOOLS_FAILED)
    const mockFailClient = {
      listTools: vi.fn().mockRejectedValue(new Error('SecretListToolsError token_abc')),
      close: vi.fn(),
    };
    const createFailClientSpy = vi.spyOn(await import('@/agent/mcpClient'), 'createMcpClient').mockResolvedValue({
      client: mockFailClient as any,
      close: vi.fn(),
    });

    const gate = new Gate();
    let listToolsErrorCaught = false;
    try {
      await connectTools('token_xyz', gate, execId);
    } catch {
      listToolsErrorCaught = true;
    }

    expect(listToolsErrorCaught).toBe(true);
    const listToolsFailEvent = logs.find(l => l.event === 'mcp_list_tools' && l.executionId === execId);
    expect(listToolsFailEvent).toBeDefined();
    expect(listToolsFailEvent.success).toBe(false);
    expect(listToolsFailEvent.error).toBe('MCP_LIST_TOOLS_FAILED');

    createFailClientSpy.mockRestore();

    // 3. Tool execution failure test
    const mockToolClient = {
      listTools: vi.fn().mockResolvedValue({
        tools: [{ name: 'failing_tool', inputSchema: { type: 'object' } }],
      }),
      callTool: vi.fn().mockRejectedValue(new Error('ToolCrash secret_token_999')),
      close: vi.fn(),
    };
    const createToolClientSpy = vi.spyOn(await import('@/agent/mcpClient'), 'createMcpClient').mockResolvedValue({
      client: mockToolClient as any,
      close: vi.fn(),
    });

    const { aiTools, close: closeTools } = await connectTools('token_xyz', gate, execId);
    const failingTool = aiTools['failing_tool'];
    let toolExecRes: any;
    try {
      toolExecRes = await failingTool.execute({ param: 'test' });
    } catch (err) {
      toolExecRes = { isError: true };
    }

    expect(toolExecRes).toBeDefined();
    const toolExecFailEvent = logs.find(l => l.event === 'mcp_tool_execution' && l.toolName === 'failing_tool' && l.executionId === execId);
    expect(toolExecFailEvent).toBeDefined();
    expect(toolExecFailEvent.success).toBe(false);
    expect(toolExecFailEvent.isError).toBe(true);

    await closeTools();
    createToolClientSpy.mockRestore();
  });

  it('injects an initialization failure containing SecretToken999 and /secret/path.js, verifying neither appears in console output or resulting API-safe error', async () => {
    const userId = crypto.randomUUID();
    const messages = [{ role: 'user', content: 'Show me veg meals' }];

    const dbInsertSpy = vi.spyOn(db, 'insert').mockImplementationOnce(() => {
      throw new Error('SecretToken999 sensitive initialization stack /secret/path.js');
    });

    let thrownError: any;
    try {
      await runAgentTurn({
        userId,
        messages,
      });
    } catch (err) {
      thrownError = err;
    }

    expect(thrownError).toBeDefined();
    expect(thrownError.message).not.toContain('SecretToken999');
    expect(thrownError.message).not.toContain('/secret/path.js');
    expect(thrownError.message).toBe('Failed to initialize agent tools.');

    const combinedLogsStr = JSON.stringify(allConsoleLogs);
    expect(combinedLogsStr).not.toContain('SecretToken999');
    expect(combinedLogsStr).not.toContain('/secret/path.js');

    dbInsertSpy.mockRestore();
  });

  it('asserts no raw error text, token, or stack appears in any captured console logs (log, error, warn)', async () => {
    const execId = 'exec-secure-comprehensive';
    const badTransportConnect = vi.spyOn(Client.prototype, 'connect').mockRejectedValueOnce(
      new Error('SecretToken999 sensitive stack at Object.run (/secret/path.js:10:20)')
    );

    try {
      await createMcpClient('bearer_token_xyz_123', execId);
    } catch {}

    const combinedLogsStr = JSON.stringify(allConsoleLogs);
    expect(combinedLogsStr).not.toContain('SecretToken999');
    expect(combinedLogsStr).not.toContain('bearer_token_xyz_123');
    expect(combinedLogsStr).not.toContain('secret/path.js');
    expect(combinedLogsStr).not.toContain('stack');

    badTransportConnect.mockRestore();
  });

  it('captures and logs agent stream errors without leaking secrets in structured diagnostics', async () => {
    const userId = crypto.randomUUID();
    const messages = [{ role: 'user', content: 'Hello' }];

    const modelOverride = new MockLanguageModelV3({
      doStream: async () => {
        throw new Error('API request failed with key sk-testsecret123 and bearer secret_token_abc');
      },
    } as any);

    const agentRes = await runAgentTurn({
      userId,
      messages,
      modelOverride,
    });

    const resp = agentRes.toUIMessageStreamResponse();
    const reader = resp.body?.getReader();
    if (reader) {
      try {
        while (true) {
          const { done } = await reader.read();
          if (done) break;
        }
      } catch {}
    }

    const streamErrorEvent = logs.find(l => l.event === 'agent_stream_error');
    expect(streamErrorEvent).toBeDefined();
    expect(streamErrorEvent.message).toContain('[REDACTED_KEY]');
    expect(streamErrorEvent.message).toContain('[REDACTED_TOKEN]');
    expect(streamErrorEvent.message).not.toContain('sk-testsecret123');
    expect(streamErrorEvent.message).not.toContain('secret_token_abc');
  });

  it('captures exception stack and cause stack, and redacts API keys, bearer tokens, and authorization headers in agent stream errors', async () => {
    const userId = crypto.randomUUID();
    const messages = [{ role: 'user', content: 'Hello' }];

    const causeError = new Error('Underlying failure authorization: Bearer secret_cause_xyz');
    const primaryError = new Error('Request error with api_key=sk-primarysecret999 and authorization: bearer token_123');
    (primaryError as any).cause = causeError;

    const modelOverride = new MockLanguageModelV3({
      doStream: async () => {
        throw primaryError;
      },
    } as any);

    const agentRes = await runAgentTurn({
      userId,
      messages,
      modelOverride,
    });

    const resp = agentRes.toUIMessageStreamResponse();
    const reader = resp.body?.getReader();
    if (reader) {
      try {
        while (true) {
          const { done } = await reader.read();
          if (done) break;
        }
      } catch {}
    }

    const streamErrorEvent = logs.find(l => l.event === 'agent_stream_error');
    expect(streamErrorEvent).toBeDefined();
    expect(streamErrorEvent.stack).toBeDefined();
    expect(streamErrorEvent.cause).toBeDefined();
    expect(streamErrorEvent.message).toContain('[REDACTED_KEY]');
    expect(streamErrorEvent.message).toContain('[REDACTED_TOKEN]');
    expect(streamErrorEvent.cause).toContain('[REDACTED_TOKEN]');
    expect(streamErrorEvent.stack).not.toContain('sk-primarysecret999');
    expect(streamErrorEvent.message).not.toContain('secret_cause_xyz');
  });

  it('prevents leaked internal reasoning ("We need to handle the error") in complete messages and split streaming chunks', async () => {
    const { isInternalNarrationLine, cleanAssistantResponse, StreamLeakProtector, sanitizeDataStreamLine } = await import('@/agent/loop');

    const leakedText = 'We need to handle the error';
    expect(isInternalNarrationLine(leakedText)).toBe(true);

    const fullMessage = 'We need to handle the error.\nHere are the available restaurants in Bengaluru.';
    const cleaned = cleanAssistantResponse(fullMessage);
    expect(cleaned).not.toContain('We need to handle the error');
    expect(cleaned).toContain('Here are the available restaurants');

    // Test split streaming chunks through StreamLeakProtector
    const protector = new StreamLeakProtector();
    const chunk1 = protector.processDelta('We need to ');
    const chunk2 = protector.processDelta('handle the error.\nHere is your menu.');
    const flushed = protector.flush();
    const combinedStreamOutput = chunk1 + chunk2 + flushed;
    expect(combinedStreamOutput).not.toContain('We need to handle the error');
    expect(combinedStreamOutput).toContain('Here is your menu.');

    // Test sanitizeDataStreamLine with '0:' protocol line
    const sanitizedLine = sanitizeDataStreamLine('0:"We need to handle the error"');
    expect(sanitizedLine).toBeNull();

    const sanitizedValidLine = sanitizeDataStreamLine('0:"Here is your veg meal option."');
    expect(sanitizedValidLine).toContain('Here is your veg meal option.');
  });

  it('exercises buffered-text flush paths without tool calls, injecting narration text that the sanitizer removes and asserting original text never appears in outgoing response', async () => {
    const { StreamLeakProtector, sanitizeDataStreamLine } = await import('@/agent/loop');

    const protector = new StreamLeakProtector();
    const inputLine = '0:"Thought: internal reasoning that must be stripped\\nHere is your valid menu response."';
    const sanitized = sanitizeDataStreamLine(inputLine, protector);
    expect(sanitized).not.toContain('Thought: internal reasoning that must be stripped');
    expect(sanitized).toContain('Here is your valid menu response.');
  });
});
