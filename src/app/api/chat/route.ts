import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { runAgentTurn } from '@/agent/loop';
import { loadOrCreateThread } from '@/genie/state';
import { hasEvalBypass, checkRateLimit } from '@/lib/rateLimit';
import { DomainError } from '@/lib/errors';
import { z } from 'zod';

export const maxDuration = 120;
export const runtime = 'nodejs';

const ChatBodySchema = z.object({
  threadId: z.string().optional(),
  messages: z.array(z.any()).min(1),
});

export async function GET(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    if (!user) {
      return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Unauthorized' } }, { status: 401 });
    }
    const url = new URL(req.url);
    const threadId = url.searchParams.get('threadId');
    if (!threadId) {
      return NextResponse.json({ error: { code: 'VALIDATION', message: 'threadId required' } }, { status: 400 });
    }
    const thread = await loadOrCreateThread(user.id, threadId);
    return NextResponse.json({ threadId: thread.id, messages: thread.messages, state: thread.state });
  } catch (err: any) {
    const isDomain = err instanceof DomainError;
    const code = isDomain ? err.code : 'NOT_FOUND';
    const message = isDomain ? err.message : 'Thread not found';
    const status = code === 'NOT_FOUND' ? 404 : 400;
    return NextResponse.json({ error: { code, message } }, { status });
  }
}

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
      console.error('ChatBodySchema validation failed');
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
      console.error('runAgentTurn error caught:', { code: err?.code || 'ERROR', message: err?.message, stack: err?.stack });
      if (err instanceof DomainError && err.code === 'NOT_FOUND') {
        return NextResponse.json({ error: { code: 'NOT_FOUND', message: err.message } }, { status: 404 });
      }
      throw err;
    }

    const response = agentRes.toUIMessageStreamResponse();
    const headers = new Headers(response.headers);
    headers.set('x-thread-id', agentRes.threadId);
    if (agentRes.executionId) {
      headers.set('x-execution-id', agentRes.executionId);
    }
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  } catch (err: any) {
    console.error('[Chat API Error]', {
      code: err?.code || 'INTERNAL_ERROR',
    });
    const isDomain = err instanceof DomainError;
    const code = isDomain ? err.code : 'INTERNAL_ERROR';
    const message = isDomain ? err.message : 'Internal error';
    const status = isDomain ? (code === 'UNAUTHENTICATED' ? 401 : code === 'NOT_FOUND' ? 404 : code === 'RATE_LIMITED' ? 429 : 400) : 500;
    return NextResponse.json({ error: { code, message } }, { status });
  }
}
