import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { getUserProfileService, updateUserProfileService } from '@/domain/profile';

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
  try {
    const user = await resolveUserFromRequest(req);
    const body = await req.json();
    const updated = await updateUserProfileService(user.id, body);
    return NextResponse.json(updated);
  } catch (err: any) {
    const code = err.code || 'VALIDATION';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
