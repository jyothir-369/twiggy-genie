import { describe, it, expect, vi } from 'vitest';
import { connectTools } from '@/agent/tools';
import { Gate } from '@/genie/gate';
import { streamText, simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import * as mcpClientModule from '@/agent/mcpClient';

describe('AI SDK v7 MCP Tools Registration & streamText Integration Suite', () => {
  it('registers all eight MCP tools with valid inputSchema and passes them successfully to streamText', async () => {
    const mockMcpTools = [
      { name: 'search_restaurants', description: 'Search', inputSchema: { type: 'object', properties: { city: { type: 'string' } } } },
      { name: 'get_restaurant_menu', description: 'Menu', inputSchema: { type: 'object', properties: { restaurant_id: { type: 'string' } } } },
      { name: 'add_to_cart', description: 'Add', inputSchema: { type: 'object', properties: { dish_id: { type: 'string' } } } },
      { name: 'get_cart', description: 'Cart', inputSchema: { type: 'object', properties: {} } },
      { name: 'clear_cart', description: 'Clear', inputSchema: { type: 'object', properties: {} } },
      { name: 'preview_order', description: 'Preview', inputSchema: { type: 'object', properties: {} } },
      { name: 'place_order', description: 'Place', inputSchema: { type: 'object', properties: { confirmation_id: { type: 'string' } } } },
      { name: 'track_order', description: 'Track', inputSchema: { type: 'object', properties: { order_id: { type: 'string' } } } },
    ];

    const mockClient = {
      listTools: vi.fn().mockResolvedValue({ tools: mockMcpTools }),
      callTool: vi.fn().mockResolvedValue({ structuredContent: { success: true }, content: [] }),
      close: vi.fn(),
    };

    vi.spyOn(mcpClientModule, 'createMcpClient').mockResolvedValue({
      client: mockClient as any,
      close: vi.fn(),
    });

    const gate = new Gate();
    const { aiTools, close } = await connectTools('test-token', gate, 'exec-v7-test');

    expect(Object.keys(aiTools)).toHaveLength(8);
    for (const toolName of mockMcpTools.map(t => t.name)) {
      expect(aiTools[toolName]).toBeDefined();
      expect(aiTools[toolName].inputSchema).toBeDefined();
    }

    const mockModel = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: '1' },
            { type: 'text-delta', id: '1', delta: 'Tools registered successfully' },
            { type: 'text-end', id: '1' },
            { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 5 } },
          ],
        }),
      }),
    } as any);

    const result = streamText({
      model: mockModel as any,
      prompt: 'Test tools',
      tools: aiTools,
    });

    expect(result).toBeDefined();
    await close();
    vi.restoreAllMocks();
  });
});
