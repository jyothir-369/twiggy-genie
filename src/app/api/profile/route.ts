import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { getUserProfileService, updateUserProfileService } from '@/domain/profile';
import { logToolAudit } from '@/mcp/audit';
import { DomainError } from '@/lib/errors';

export async function GET(req: Request) {
  try {
    const user = await resolveUserFromRequest(req);
    const profile = await getUserProfileService(user.id);
    return NextResponse.json(profile);
  } catch (err: any) {
    const code = err.code || 'UNAUTHENTICATED';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}

export async function PATCH(req: Request) {
  const start = Date.now();
  let user: any = null;
  let body: any = {};
  try {
    user = await resolveUserFromRequest(req).catch(() => null);
    body = await req.json().catch(() => ({}));
    const updated = await updateUserProfileService(user.id, body);
    const latency = Date.now() - start;
    await logToolAudit(user?.id || null, 'rest', 'updateProfile', body, 'ok', undefined, latency);
    return NextResponse.json(updated);
  } catch (err: any) {
    const latency = Date.now() - start;
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    const outcome = err instanceof DomainError ? 'blocked' : 'error';
    await logToolAudit(user?.id || null, 'rest', 'updateProfile', body, outcome, code, latency);
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
