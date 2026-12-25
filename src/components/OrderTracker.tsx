'use client';

import React, { useEffect, useState } from 'react';

export function OrderTracker({ orderId }: { orderId: string }) {
  const [order, setOrder] = useState<any>(null);
  const [cancelling, setCancelling] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'connecting' | 'connected' | 'polling' | 'error' | 'terminal'>('connecting');
  const [remainingEtaMin, setRemainingEtaMin] = useState<number | null>(null);

  useEffect(() => {
    if (!orderId) return;

    let isMounted = true;
    let pollInterval: any = null;
    let eventSource: EventSource | null = null;
    let errorCount = 0;

    const fetchOrder = async () => {
      try {
        const res = await fetch(`/api/orders/${orderId}`);
        if (res.ok && isMounted) {
          const data = await res.json();
          setOrder(data);
          if (['DELIVERED', 'CANCELLED'].includes(data.status)) {
            setConnectionStatus('terminal');
            if (pollInterval) clearInterval(pollInterval);
            if (eventSource) eventSource.close();
          }
        }
      } catch (e) {
        console.error(e);
        if (isMounted) setConnectionStatus('error');
      }
    };

    fetchOrder();

    eventSource = new EventSource(`/api/orders/${orderId}/stream`);

    eventSource.onopen = () => {
      if (isMounted) {
        setConnectionStatus('connected');
        errorCount = 0;
        if (pollInterval) {
          clearInterval(pollInterval);
          pollInterval = null;
        }
      }
    };

    eventSource.addEventListener('status', (e: MessageEvent) => {
      try {
        const data = JSON.parse(e.data);
        if (isMounted) {
          setOrder(data);
          setConnectionStatus('connected');
          errorCount = 0;
          if (['DELIVERED', 'CANCELLED'].includes(data.status)) {
            setConnectionStatus('terminal');
            eventSource?.close();
            if (pollInterval) clearInterval(pollInterval);
          }
        }
      } catch (err) {
        console.error(err);
      }
    });

    eventSource.onerror = () => {
      // Preserve native EventSource reconnection without permanently closing eventSource on transient errors.
      // Use fallback polling only if errors accumulate, without disabling native reconnection.
      if (isMounted) {
        errorCount++;
        setConnectionStatus('connecting');
        if (errorCount >= 3 && !pollInterval) {
          setConnectionStatus('polling');
          pollInterval = setInterval(fetchOrder, 3000);
        }
      }
    };

    return () => {
      isMounted = false;
      if (eventSource) eventSource.close();
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [orderId]);

  // Live ETA countdown timer that decreases continuously without resetting every second, reconciled with fresh server updates
  useEffect(() => {
    if (!order || ['DELIVERED', 'CANCELLED'].includes(order.status)) return;

    const initialEta = order.etaRemainingMin !== undefined && order.etaRemainingMin !== null
      ? order.etaRemainingMin
      : (order.etaMin || order.eta_min || 30);

    let anchorEta = initialEta;
    const anchorTime = Date.now();
    const simSpeed = order.simSpeed || order.sim_speed;

    const updateRemaining = () => {
      if (simSpeed !== undefined && simSpeed !== null) {
        const elapsedRealSec = (Date.now() - anchorTime) / 1000;
        const elapsedSimMin = (elapsedRealSec / 60) * simSpeed;
        const remaining = Math.max(0, Math.round(anchorEta - elapsedSimMin));
        setRemainingEtaMin(remaining);
      } else {
        const elapsedRealSec = Math.floor((Date.now() - anchorTime) / 1000);
        const remaining = Math.max(0, anchorEta - Math.floor(elapsedRealSec / 60));
        setRemainingEtaMin(remaining);
      }
    };

    updateRemaining();
    const timer = setInterval(updateRemaining, 1000);
    return () => clearInterval(timer);
  }, [order?.order_id || order?.id, order?.status, order?.etaRemainingMin, order?.simSpeed]);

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
  const displayEta = remainingEtaMin !== null ? remainingEtaMin : (order.etaMin || order.eta_min || 30);

  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm space-y-4">
      <div className="flex items-center justify-between border-b border-gray-100 pb-3">
        <div>
          <div className="flex items-center space-x-2">
            <h3 className="font-bold text-gray-900 text-sm">Live Order Tracker</h3>
            <span className={`w-2 h-2 rounded-full ${
              connectionStatus === 'connected' ? 'bg-green-500' :
              connectionStatus === 'polling' ? 'bg-yellow-500' :
              connectionStatus === 'error' ? 'bg-red-500' :
              connectionStatus === 'terminal' ? 'bg-gray-400' : 'bg-blue-500'
            }`} title={`Status: ${connectionStatus}`} />
          </div>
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
            <span className="text-[#ff5200]">{displayEta} mins remaining (Total: {order.etaMin || order.eta_min || 30} mins)</span>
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
