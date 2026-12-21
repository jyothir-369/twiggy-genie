import { NextResponse } from 'next/server';
import { runSeed } from '../../../../../scripts/seed';
import { hasEvalBypass } from '@/lib/rateLimit';

export async function POST(req: Request) {
  if (!hasEvalBypass(req)) {
    return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: 'Evaluation bypass secret required for reset.' } }, { status: 401 });
  }
  try {
    await runSeed();
    return NextResponse.json({ status: 'ok', message: 'Database reset and re-seeded successfully from twiggy_genie_v1 dataset.' });
  } catch (err: any) {
    return NextResponse.json({ error: { code: 'VALIDATION', message: err.message } }, { status: 400 });
  }
}
