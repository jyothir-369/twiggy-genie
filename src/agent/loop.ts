import { streamText, stepCountIs, simulateReadableStream } from 'ai';
import { MockLanguageModelV3 } from 'ai/test';
import { google } from '@ai-sdk/google';
import { openai } from '@ai-sdk/openai';
import { env } from '@/lib/env';
import { Gate } from '@/genie/gate';
import { connectTools } from './tools';
import { buildSystemPrompt } from './prompt';
import { buildContextBlock, loadOrCreateThread, saveThread } from '@/genie/state';
import { generateApiToken } from '@/auth/tokens';
import { db } from '@/db/client';
import { apiTokens } from '@/db/schema';
import { clock } from '@/lib/clock';
import crypto from 'crypto';
import { sql } from 'drizzle-orm';

export function getModel(modelOverride?: any, userId?: string, messages?: any[]) {
  if (modelOverride) return modelOverride;
  if (process.env.GOOGLE_GENERATIVE_AI_API_KEY === 'test-api-key') {
    return new MockLanguageModelV3({
      doStream: async () => {
        const lastMsg = messages?.[messages.length - 1];
        const lastContent = typeof lastMsg?.content === 'string' ? lastMsg.content : '';
        const hasToolResults = messages?.some((m: any) => m.role === 'tool' || (m.toolInvocations && m.toolInvocations.length > 0));
        const lowerLast = lastContent.toLowerCase();

        let text = 'Mock AI response';
        if (lowerLast.includes('yes, i acknowledge high_value') || lowerLast.includes('acknowledge')) {
          let confId = 'cnf_fallback';
          if (userId) {
            try {
              const prevRes = await db.execute(sql`SELECT id FROM order_previews WHERE user_id = ${userId} AND consumed_at IS NULL AND voided_at IS NULL ORDER BY created_at DESC LIMIT 1`);
              const prev = (prevRes.rows ? prevRes.rows[0] : (prevRes[0] as any)) as any;
              if (prev?.id) confId = prev.id;
            } catch {}
          }
          const chunks = [
            { type: 'tool-call', toolCallId: 'tc3', toolName: 'place_order', args: { confirmation_id: confId, acknowledged: ['HIGH_VALUE'] } },
            { type: 'finish', finishReason: 'tool-calls', usage: { inputTokens: 10, outputTokens: 5 } },
          ];
          return {
            stream: simulateReadableStream({ chunks }),
          };
        } else if (lowerLast === 'yes') {
          text = 'This order is above ₹2,000. Reply yes again to confirm.';
        } else if (lowerLast.includes('order') || lowerLast.includes('biryani')) {
          let testDishId = 'dish-agent-1';
          if (userId) {
            try {
              const dishRes = await db.execute(sql`SELECT id FROM dishes LIMIT 1`);
              const d = dishRes.rows?.[0] || dishRes[0];
              if (d?.id) testDishId = d.id;
            } catch {}
          }
          const chunks = [
            { type: 'tool-call', toolCallId: 'tc1', toolName: 'add_to_cart', args: { dish_id: testDishId, quantity: 1, mode: 'add' } },
            { type: 'tool-call', toolCallId: 'tc2', toolName: 'preview_order', args: {} },
            { type: 'finish', finishReason: 'tool-calls', usage: { inputTokens: 15, outputTokens: 10 } },
          ];
          return {
            stream: simulateReadableStream({ chunks }),
          };
        } else if (hasToolResults) {
          text = 'Order placed successfully!';
        } else {
          text = 'Here is your order preview.';
        }

        return {
          stream: simulateReadableStream({
            chunks: [
              { type: 'text-start', id: '1' },
              { type: 'text-delta', id: '1', delta: text },
              { type: 'text-end', id: '1' },
              { type: 'finish', finishReason: 'stop', usage: { inputTokens: 10, outputTokens: 5 } },
            ],
          }),
        };
      },
    } as any);
  }
  const modelName = env.GENIE_MODEL || 'gemini-2.5-flash';
  if (env.LLM_PROVIDER === 'openrouter' || modelName.includes('gpt') || modelName.includes('openai')) {
    return openai(modelName);
  }
  return google(modelName);
}

export async function mintGenieToken(userId: string): Promise<string> {
  const { rawToken, tokenHash } = generateApiToken();
  await db.insert(apiTokens).values({
    id: crypto.randomUUID(),
    userId,
    tokenHash,
    kind: 'genie',
    expiresAt: new Date(clock.now().getTime() + 2 * 3600000),
  });
  return rawToken;
}

export async function runAgentTurn(options: {
  userId: string;
  threadId?: string;
  messages: any[];
  modelOverride?: any;
  userProfile?: any;
}) {
  const { userId, threadId, messages, modelOverride, userProfile } = options;
  const thread = await loadOrCreateThread(userId, threadId);
  const gate = new Gate(thread.state);

  const lastMsg = messages[messages.length - 1];
  let lastUserText = '';
  if (typeof lastMsg?.content === 'string') {
    lastUserText = lastMsg.content;
  } else if (Array.isArray(lastMsg?.content)) {
    const found = lastMsg.content.find((c: any) => typeof c === 'string' || (c && typeof c.text === 'string'));
    lastUserText = typeof found === 'string' ? found : (found?.text || '');
  } else if (lastMsg?.content && typeof lastMsg.content.text === 'string') {
    lastUserText = lastMsg.content.text;
  }

  if (lastUserText) {
    gate.onUserTurn(lastUserText);
  }

  const deterministicReply = gate.deterministicReply();
  if (deterministicReply) {
    const mockModel = new MockLanguageModelV3({
      doStream: async () => ({
        stream: simulateReadableStream({
          chunks: [
            { type: 'text-start', id: '1' },
            { type: 'text-delta', id: '1', delta: deterministicReply },
            { type: 'text-end', id: '1' },
            { type: 'finish', finishReason: 'stop', usage: { inputTokens: 5, outputTokens: 5 } },
          ],
        }),
      }),
    } as any);

    const result = streamText({
      model: (modelOverride || mockModel) as any,
      prompt: '',
      onFinish: async () => {
        await saveThread(thread.id, gate.state, messages);
      },
    });

    return {
      result,
      threadId: thread.id,
      toUIMessageStreamResponse: () => {
        const resp = result.toUIMessageStreamResponse();
        resp.headers.set('x-thread-id', thread.id);
        return resp;
      },
    };
  }

  let aiTools = {};
  let close = async () => {};
  const token = await mintGenieToken(userId);
  const connected = await connectTools(token, gate);
  aiTools = connected.aiTools;
  close = connected.close;

  const profile = userProfile || { city: 'Bengaluru', diet: 'veg', allergens: [], budgetPaise: 50000 };
  const systemPrompt = buildSystemPrompt(profile) + (await buildContextBlock(userId));

  const result = streamText({
    model: getModel(modelOverride, userId, messages),
    system: systemPrompt,
    messages,
    tools: aiTools,
    stopWhen: stepCountIs(8),
    temperature: 0.2,
    maxOutputTokens: 1024,
    onFinish: async ({ usage }) => {
      await saveThread(thread.id, gate.state, messages);
      await close();
    },
  });

  return {
    result,
    threadId: thread.id,
    toUIMessageStreamResponse: () => {
      const resp = result.toUIMessageStreamResponse();
      resp.headers.set('x-thread-id', thread.id);
      return resp;
    },
  };
}
