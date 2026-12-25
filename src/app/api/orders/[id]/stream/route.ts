import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { trackOrderService } from '@/domain/orders';
import { syncOrder } from '@/domain/simulator';
import { clock } from '@/lib/clock';
import { db } from '@/db/client';
import { sql } from 'drizzle-orm';

export const maxDuration = 300;
export const runtime = 'nodejs';

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  let user;
  try {
    user = await resolveUserFromRequest(req);
  } catch (err: any) {
    return NextResponse.json({ error: { code: 'UNAUTHENTICATED', message: err.message } }, { status: 401 });
  }

  const { id } = await params;
  try {
    const ordRes = await db.execute(sql`SELECT user_id FROM orders WHERE id = ${id}`);
    const ord = ordRes.rows?.[0] || ordRes[0];
    if (!ord || (ord.user_id || ord.userId) !== user.id) {
      return NextResponse.json({ error: { code: 'NOT_FOUND', message: 'Order not found' } }, { status: 404 });
    }
    await trackOrderService(user.id, id);
  } catch (err: any) {
    const code = err.code || 'NOT_FOUND';
    const status = code === 'UNAUTHENTICATED' ? 401 : 404;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }

  try {
    const stream = new ReadableStream({
      async start(controller) {
        const enc = new TextEncoder();
        let lastStatus = '';
        const send = (event: string, data: unknown) => {
          try {
            const frame =
              `event: ${event}\n` +
              `data: ${JSON.stringify(data)}\n\n`;
            controller.enqueue(enc.encode(frame));
          } catch {}
        };

        const abortHandler = () => {
          try {
            controller.close();
          } catch {}
        };
        req.signal.addEventListener('abort', abortHandler);

        try {
          // Send current status immediately on connection
          const initialOrder = await syncOrder(id, user.id, clock.now());
          if (initialOrder && initialOrder.userId === user.id) {
            lastStatus = initialOrder.status;
            send('status', initialOrder);
            if (['DELIVERED', 'CANCELLED'].includes(initialOrder.status)) {
              controller.close();
              return;
            }
          }
        } catch (e: any) {
          send('error', { code: e.code || 'ERROR', message: e.message });
          controller.close();
          return;
        }

        while (!req.signal.aborted) {
          await new Promise((resolve) => setTimeout(resolve, 2000));
          if (req.signal.aborted) break;

          try {
            const order = await syncOrder(id, user.id, clock.now());
            if (!order || order.userId !== user.id) {
              send('error', { code: 'NOT_FOUND', message: 'Order not found' });
              break;
            }

            if (order.status !== lastStatus) {
              lastStatus = order.status;
              send('status', order);
            }

            if (['DELIVERED', 'CANCELLED'].includes(order.status)) {
              break;
            }
          } catch (e: any) {
            send('error', { code: e.code || 'ERROR', message: e.message });
            break;
          }

          send('ping', { time: clock.now().toISOString() });
        }
        try {
          controller.close();
        } catch {}
      },
    });

    return new Response(stream, {
      headers: {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache, no-transform',
        connection: 'keep-alive',
      },
    });
  } catch (err: any) {
    const code = err.code || 'UNAUTHENTICATED';
    const status = code === 'UNAUTHENTICATED' ? 401 : 400;
    return NextResponse.json({ error: { code, message: err.message } }, { status });
  }
}
