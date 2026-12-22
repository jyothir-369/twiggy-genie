'use client';

import React, { useState } from 'react';
import { AppShell } from '@/components/AppShell';
import { ChatPane } from '@/components/ChatPane';
import { CartPanel } from '@/components/CartPanel';
import { OrderTracker } from '@/components/OrderTracker';

export default function GeniePage() {
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);

  return (
    <AppShell>
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <ChatPane onOrderPlaced={setActiveOrderId} />
        </div>

        <div className="space-y-6">
          <CartPanel onOrderPlaced={setActiveOrderId} />
          {activeOrderId && <OrderTracker orderId={activeOrderId} />}
        </div>
      </div>
    </AppShell>
  );
}
