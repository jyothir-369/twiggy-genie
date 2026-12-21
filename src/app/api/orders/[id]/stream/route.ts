import { NextResponse } from 'next/server';
import { resolveUserFromRequest } from '@/auth/resolve';
import { trackOrderService } from '@/domain/orders';
import { syncOrder } from '@/domain/simulator';
import { clock } from '@/lib/clock';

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
          controller.enqueue(enc.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        };

        while (!req.signal.aborted) {
          try {
            const order = await syncOrder(id, clock.now());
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
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        controller.close();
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
