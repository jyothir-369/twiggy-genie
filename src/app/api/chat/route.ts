import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { runAgentTurn } from '@/agent/loop';
import { hasEvalBypass, checkRateLimit } from '@/lib/rateLimit';
import { z } from 'zod';

export const maxDuration = 120;
export const runtime = 'nodejs';

const ChatBodySchema = z.object({
  threadId: z.string().optional(),
  messages: z.array(z.any()).min(1),
});

export async function POST(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    if (!user) {
      return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Unauthorized' } }, { status: 401 });
    }

    if (!hasEvalBypass(req)) {
      try {
        checkRateLimit(`chat:${user.id}`, 600, 60000);
      } catch (err: any) {
        return NextResponse.json({ error: { code: 'RATE_LIMITED', message: err.message } }, { status: 429 });
      }
    }

    const body = await req.json().catch(() => ({}));
    const parsed = ChatBodySchema.safeParse(body);
    if (!parsed.success) {
      console.error('ChatBodySchema validation failed:', parsed.error, 'body:', body);
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'Invalid chat request payload. messages array required.' } }, { status: 400 });
    }

    const { threadId, messages } = parsed.data;
    const cleanThreadId = threadId && threadId !== 'undefined' && threadId !== 'null' ? threadId : undefined;

    let agentRes;
    try {
      agentRes = await runAgentTurn({
        userId: user.id,
        threadId: cleanThreadId,
        messages,
        userProfile: user,
      });
    } catch (err: any) {
      console.error('runAgentTurn error caught:', err, 'code:', err?.code, 'message:', err?.message, 'name:', err?.name);
      if (err.code === 'NOT_FOUND' || err.message?.includes('Thread not found') || err?.name === 'DomainError') {
        return NextResponse.json({ error: { code: 'NOT_FOUND', message: err.message } }, { status: 404 });
      }
      throw err;
    }

    const response = agentRes.toUIMessageStreamResponse();
    const headers = new Headers(response.headers);
    headers.set('x-thread-id', agentRes.threadId);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (err: any) {
    console.error('Chat API Error caught:', err?.message, err?.code, err?.stack);
    const code = err.code || 'INTERNAL_ERROR';
    const status = code === 'UNAUTHENTICATED' ? 401 : code === 'NOT_FOUND' ? 404 : 400;
    return NextResponse.json({ error: { code, message: err.message || 'Internal error' } }, { status });
  }
}
