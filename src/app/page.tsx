'use client';

import React, { useState } from 'react';
import { ProfileBar } from '@/components/ProfileBar';
import { ChatPane } from '@/components/ChatPane';
import { CartPanel } from '@/components/CartPanel';
import { OrderTracker } from '@/components/OrderTracker';

export default function HomePage() {
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [authKey, setAuthKey] = useState(0);

  const handleAuthSuccess = () => {
    setAuthKey(prev => prev + 1);
  };

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      <ProfileBar key={`profile-${authKey}`} onAuthSuccess={handleAuthSuccess} />

      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2">
          <ChatPane key={`chat-${authKey}`} onOrderPlaced={setActiveOrderId} />
        </div>

        <div className="space-y-6">
          <CartPanel key={`cart-${authKey}`} onOrderPlaced={setActiveOrderId} />
          {activeOrderId && <OrderTracker orderId={activeOrderId} />}
        </div>
      </main>
    </div>
  );
}
