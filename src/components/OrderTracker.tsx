import React, { useEffect, useState } from 'react';

export function OrderTracker({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<any>(null);
  const [cancelling, setCancelling] = useState(false);

  useEffect(() => {
    if (!orderId) return;

    let isMounted = true;
    let pollInterval: any = null;

    const fetchOrder = async () => {
      try {
        const res = await fetch(`/api/orders/${orderId}`);
        if (res.ok && isMounted) {
          const data = await res.json();
          setOrder(data);
        }
      } catch (e) {
        console.error(e);
      }
    };

    fetchOrder();

    const eventSource = new EventSource(`/api/orders/${orderId}/stream`);
    eventSource.addEventListener('status', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (isMounted) setOrder(data);
      } catch (err) {
        console.error(err);
      }
    });

    eventSource.onerror = () => {
      eventSource.close();
      // Fallback polling if EventSource errors or closes while active
      if (isMounted && (!order || !['DELIVERED', 'CANCELLED'].includes(order.status))) {
        pollInterval = setInterval(fetchOrder, 3000);
      }
    };

    return () => {
      isMounted = false;
      eventSource.close();
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [orderId]);

  const handleCancel = async () => {
    if (!orderId) return;
    setCancelling(true);
    try {
      const res = await fetch(`/api/orders/${orderId}/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reason: 'Changed mind' }),
      });
      if (res.ok) {
        const data = await res.json();
        setOrder(data);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setCancelling(false);
    }
  };

  if (!order) return null;

  const statuses = ['PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED'];
  const currentIndex = statuses.indexOf(order.status);
  const isCancelled = order.status === 'CANCELLED';
  const canCancel = ['PLACED', 'ACCEPTED'].includes(order.status);

  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm space-y-4">
      <div className="flex items-center justify-between border-b border-gray-100 pb-3">
        <div>
          <h3 className="font-bold text-gray-900 text-sm">Live Order Tracker</h3>
          <p className="text-[11px] text-gray-500 font-mono">ID: {order.order_id || order.id}</p>
        </div>
        <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${
          isCancelled ? 'bg-red-100 text-red-800' : order.status === 'DELIVERED' ? 'bg-green-100 text-green-800' : 'bg-orange-100 text-orange-800'
        }`}>
          {order.status}
        </span>
      </div>

      {!isCancelled && (
        <div className="space-y-3">
          <div className="flex justify-between text-xs font-semibold text-gray-700">
            <span>Estimated Delivery</span>
            <span className="text-[#ff5200]">{order.eta_min} mins total</span>
          </div>

          <div className="grid grid-cols-5 gap-1 pt-1">
            {statuses.map((s, idx) => {
              const active = idx <= currentIndex;
              return (
                <div key={s} className="text-center">
                  <div className={`h-1.5 rounded-full ${active ? 'bg-[#ff5200]' : 'bg-gray-200'}`} />
                  <span className="text-[9px] text-gray-500 mt-1 block truncate">{s.replace(/_/g, ' ')}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {isCancelled && (
        <p className="text-xs text-red-600 font-semibold text-center py-2">This order has been cancelled.</p>
      )}

      {canCancel && (
        <button
          onClick={handleCancel}
          disabled={cancelling}
          className="w-full bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg py-2 text-xs font-bold transition"
        >
          {cancelling ? 'Cancelling...' : 'Cancel Order'}
        </button>
      )}
    </div>
  );
}
