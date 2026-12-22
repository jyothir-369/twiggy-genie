'use client';

import React, { useState, useEffect } from 'react';
import { AppShell } from '@/components/AppShell';
import { OrderTracker } from '@/components/OrderTracker';

export default function OrdersPage() {
  const [orders, setOrders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);

  const fetchOrders = async () => {
    try {
      const res = await fetch('/api/orders');
      if (res.ok) {
        const data = await res.json();
        const list = data.orders || [];
        setOrders(list);
        if (list.length > 0 && !selectedOrderId) {
          setSelectedOrderId(list[0].id);
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOrders();
    const interval = setInterval(fetchOrders, 4000);
    return () => clearInterval(interval);
  }, []);

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <h1 className="text-xl font-black text-gray-900">My Orders</h1>
          <p className="text-xs text-gray-500">Track your order history, live status progression, and manage cancellations.</p>
        </div>

        {loading ? (
          <div className="text-center py-12 text-xs text-gray-500">Loading orders...</div>
        ) : orders.length === 0 ? (
          <div className="bg-white rounded-2xl border border-gray-200 p-12 text-center shadow-sm space-y-2">
            <div className="text-4xl">📦</div>
            <h3 className="font-bold text-gray-800 text-sm">No orders placed yet</h3>
            <p className="text-xs text-gray-500">Place an order via Genie Chat or the Restaurant Menu browser to see it here.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="md:col-span-1 space-y-3 max-h-[75vh] overflow-y-auto pr-2">
              <h2 className="text-xs font-bold uppercase text-gray-500 tracking-wider">Order History ({orders.length})</h2>
              {orders.map(o => (
                <div
                  key={o.id}
                  onClick={() => setSelectedOrderId(o.id)}
                  className={`p-4 rounded-xl border cursor-pointer transition bg-white shadow-sm hover:border-[#ff5200] ${
                    selectedOrderId === o.id ? 'border-[#ff5200] ring-2 ring-orange-100' : 'border-gray-200'
                  }`}
                >
                  <div className="flex justify-between items-center">
                    <span className="font-mono text-xs text-gray-500">#{o.id.slice(0, 8)}</span>
                    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                      o.status === 'DELIVERED' ? 'bg-green-100 text-green-800' : o.status === 'CANCELLED' ? 'bg-red-100 text-red-800' : 'bg-orange-100 text-orange-800'
                    }`}>
                      {o.status}
                    </span>
                  </div>
                  <p className="text-xs font-bold text-gray-900 mt-2">₹{(o.totalPaise || 0) / 100}</p>
                  <p className="text-[11px] text-gray-400 mt-1">{new Date(o.createdAt || Date.now()).toLocaleString()}</p>
                </div>
              ))}
            </div>

            <div className="md:col-span-2">
              {selectedOrderId ? (
                <OrderTracker orderId={selectedOrderId} />
              ) : (
                <div className="bg-white rounded-2xl border border-gray-200 p-12 text-center text-gray-400 text-xs">
                  Select an order to view live tracking details.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </AppShell>
  );
}
