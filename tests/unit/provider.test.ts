import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

describe('LLM Provider Selection and Configuration', () => {
  const originalEnv = process.env;

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('selects omniroute provider when LLM_PROVIDER=omniroute or model is openrouter/*', async () => {
    process.env.LLM_PROVIDER = 'omniroute';
    process.env.GENIE_MODEL = 'openrouter/openrouter/free';
    process.env.OMNIROUTE_API_KEY = 'test-omni-key';
    process.env.OMNIROUTE_BASE_URL = 'http://localhost:20128/v1';

    const { env } = await import('@/lib/env');
    expect(env.LLM_PROVIDER).toBe('omniroute');
    expect(env.GENIE_MODEL).toBe('openrouter/openrouter/free');

    const { getModel } = await import('@/agent/loop');
    const model = getModel();
    expect(model).toBeDefined();
    expect(model.provider).toMatch(/anthropic/i);
    expect(model.modelId).toBe('openrouter/openrouter/free');
  }, 20000);

  it('selects google provider by default when LLM_PROVIDER=google', async () => {
    process.env.LLM_PROVIDER = 'google';
    process.env.GENIE_MODEL = 'gemini-2.5-flash';
    delete process.env.OMNIROUTE_API_KEY;

    const { env } = await import('@/lib/env');
    expect(env.LLM_PROVIDER).toBe('google');

    const { getModel } = await import('@/agent/loop');
    const model = getModel();
    expect(model).toBeDefined();
    expect(model.modelId).toBe('gemini-2.5-flash');
  }, 20000);

  it('retains required model metadata (provider, modelId, specificationVersion, supportedUrls) using prototype getters and exercises production interceptModel with streamText', async () => {
    const { streamText, simulateReadableStream } = await import('ai');
    const { interceptModel } = await import('@/agent/loop');

    class CustomPrototypeModel {
      readonly specificationVersion = 'v4';
      readonly modelId = 'custom-proto-model';
      readonly prefix = 'bound-proto';
      doStreamCallCount = 0;

      get provider() {
        return 'anthropic.messages';
      }

      get supportedUrls() {
        return { 'image/*': [/https:\/\/.*/] };
      }

      async doStream(_options: any) {
        this.doStreamCallCount++;
        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: '1' },
              { type: 'text-delta', id: '1', delta: 'Proto getter wrapper test' },
              { type: 'text-end', id: '1' },
              { type: 'finish', finishReason: 'stop', usage: { inputTokens: 4, outputTokens: 4 } },
            ],
          }),
        };
      }

      async doGenerate(_options: any) {
        return { text: `${this.prefix} generate`, finishReason: 'stop', usage: { inputTokens: 4, outputTokens: 4 } };
      }
    }

    let capturedStream: any = null;
    let captureCount = 0;
    const baseModel = new CustomPrototypeModel();
    const wrappedModel = interceptModel(baseModel, (stream) => {
      captureCount++;
      capturedStream = stream;
    });

    // Verify metadata preservation & prototype getters
    expect(wrappedModel.provider).toBe('anthropic.messages');
    expect(wrappedModel.provider.split('.')).toEqual(['anthropic', 'messages']);
    expect(wrappedModel.modelId).toBe('custom-proto-model');
    expect(wrappedModel.specificationVersion).toBe('v4');
    expect(wrappedModel.supportedUrls).toEqual({ 'image/*': [/https:\/\/.*/] });

    // Verify original method binding & execution (reading instance property via this)
    const genRes = await wrappedModel.doGenerate({});
    expect(genRes.text).toBe('bound-proto generate');

    // Verify streamText execution through production wrapper
    const result = streamText({
      model: wrappedModel as any,
      prompt: 'test prompt',
    });

    const text = await result.text;
    expect(text).toBe('Proto getter wrapper test');
    expect(capturedStream).toBeDefined();
    expect(captureCount).toBe(1);
    expect(baseModel.doStreamCallCount).toBe(1);
  }, 15000);
});
