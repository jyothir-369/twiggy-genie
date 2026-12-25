import { NextResponse } from 'next/server';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';
import { syncOrder } from '@/domain/simulator';
import { clock } from '@/lib/clock';
import { env } from '@/lib/env';

export const maxDuration = 60;
export const runtime = 'nodejs';

export async function GET(req: Request) {
  const cronSecret = env.CRON_SECRET;
  if (!cronSecret || cronSecret.trim() === '') {
    return NextResponse.json({
      error: { code: 'SERVER_CONFIGURATION', message: 'CRON_SECRET is not configured on the server.' }
    }, { status: 500 });
  }

  const authHeader = req.headers.get('authorization');
  const xCronSecret = req.headers.get('x-cron-secret');
  const expectedBearer = `Bearer ${cronSecret}`;

  if (!authHeader && !xCronSecret) {
    return NextResponse.json({
      error: { code: 'UNAUTHENTICATED', message: 'Missing authentication credentials for cron.' }
    }, { status: 401 });
  }

  const isValid = (authHeader === expectedBearer) || (xCronSecret === cronSecret);
  if (!isValid) {
    return NextResponse.json({
      error: { code: 'UNAUTHENTICATED', message: 'Invalid cron credentials.' }
    }, { status: 401 });
  }

  try {
    const ordersRes = await db.execute(sql`
      SELECT id, user_id AS "userId" FROM orders
      WHERE status NOT IN ('DELIVERED', 'CANCELLED')
      ORDER BY placed_at ASC
      LIMIT 50
    `);
    const activeOrders = ordersRes.rows || ordersRes;

    let advancedCount = 0;
    for (const ord of activeOrders) {
      try {
        const orderId = (ord as any).id;
        const userId = (ord as any).userId || (ord as any).user_id;
        if (orderId && userId) {
          await syncOrder(orderId, userId, clock.now());
          advancedCount++;
        }
      } catch (err) {
        console.error(`Failed to advance order:`, err);
      }
    }

    return NextResponse.json({
      success: true,
      advanced: advancedCount,
      timestamp: clock.now().toISOString(),
    });
  } catch (err: any) {
    return NextResponse.json({ error: { code: 'INTERNAL_ERROR', message: err.message } }, { status: 500 });
  }
}

export async function POST(req: Request) {
  return GET(req);
}
