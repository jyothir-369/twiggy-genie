'use client';

import React, { useEffect, useState } from 'react';

export function CartPanel({ onOrderPlaced }: { onOrderPlaced: (orderId: string) => void }) {
  const [cart, setCart] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [unauthorized, setUnauthorized] = useState(false);

  const fetchCart = async () => {
    try {
      const res = await fetch('/api/cart');
      if (res.ok) {
        const data = await res.json();
        setCart(data);
        setUnauthorized(false);
      } else if (res.status === 401) {
        setUnauthorized(true);
        setCart(null);
      }
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    fetchCart();
    const interval = setInterval(() => {
      fetchCart();
    }, 3000);
    return () => clearInterval(interval);
  }, []);

  const handleClear = async () => {
    setLoading(true);
    try {
      await fetch('/api/cart', { method: 'DELETE' });
      await fetchCart();
    } finally {
      setLoading(false);
    }
  };

  const updateQuantity = async (dishId: string, quantity: number) => {
    try {
      await fetch('/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dishId, quantity, mode: 'set' }),
      });
      await fetchCart();
    } catch (e) {
      console.error(e);
    }
  };

  if (unauthorized) {
    return (
      <div className="bg-white rounded-2xl border border-gray-200 p-6 text-center shadow-sm">
        <div className="text-3xl mb-2">🔒</div>
        <h3 className="font-bold text-gray-800 text-sm">Sign in to view cart</h3>
        <p className="text-xs text-gray-500 mt-1">Please sign in above to manage your cart and place orders.</p>
      </div>
    );
  }

  if (!cart || !cart.items || cart.items.length === 0) {
    return (
      <div className="bg-white rounded-2xl border border-gray-200 p-6 text-center shadow-sm">
        <div className="text-3xl mb-2">🛒</div>
        <h3 className="font-bold text-gray-800 text-sm">Your cart is empty</h3>
        <p className="text-xs text-gray-500 mt-1">Ask Genie to find something delicious or search the menu.</p>
      </div>
    );
  }

  const subtotalPaise = cart.subtotalPaise || 0;
  const subtotalInr = subtotalPaise / 100;
  const deliveryFeeInr = cart.restaurant ? 40 : 0;
  const taxesInr = Math.round(subtotalInr * 0.05 * 100) / 100;
  const totalInr = subtotalInr + deliveryFeeInr + taxesInr;

  return (
    <div className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm space-y-4">
      <div className="flex items-center justify-between border-b border-gray-100 pb-3">
        <div>
          <h3 className="font-bold text-gray-900 text-sm">Your Cart</h3>
          {cart.restaurant && <p className="text-xs text-[#ff5200] font-medium">{cart.restaurant.name}</p>}
        </div>
        <button
          onClick={handleClear}
          disabled={loading}
          className="text-xs text-red-600 hover:text-red-800 font-semibold"
        >
          Clear Cart
        </button>
      </div>

      <div className="space-y-3 max-h-64 overflow-y-auto pr-1">
        {cart.items.map((item: any) => {
          const unitPriceInr = (item.pricePaise || 0) / 100;
          const lineTotalInr = unitPriceInr * item.quantity;
          return (
            <div key={item.dishId || item.id} className="flex items-center justify-between text-xs">
              <div className="flex-1 pr-2">
                <p className="font-medium text-gray-800 line-clamp-1">{item.dishName || item.name}</p>
                <p className="text-gray-500">₹{unitPriceInr} each</p>
              </div>
              <div className="flex items-center space-x-1.5 bg-gray-50 border border-gray-200 rounded-lg p-1">
                <button
                  onClick={() => updateQuantity(item.dishId, item.quantity - 1)}
                  className="w-5 h-5 flex items-center justify-center font-bold text-gray-600 hover:bg-white rounded"
                >
                  -
                </button>
                <span className="font-semibold px-1 text-gray-800">{item.quantity}</span>
                <button
                  onClick={() => updateQuantity(item.dishId, item.quantity + 1)}
                  className="w-5 h-5 flex items-center justify-center font-bold text-gray-600 hover:bg-white rounded"
                >
                  +
                </button>
              </div>
              <span className="font-bold text-gray-900 ml-3 w-12 text-right">₹{lineTotalInr}</span>
            </div>
          );
        })}
      </div>

      <div className="border-t border-gray-100 pt-3 space-y-1.5 text-xs text-gray-600">
        <div className="flex justify-between">
          <span>Subtotal</span>
          <span>₹{subtotalInr}</span>
        </div>
        <div className="flex justify-between">
          <span>Delivery Fee</span>
          <span>₹{deliveryFeeInr}</span>
        </div>
        <div className="flex justify-between">
          <span>Taxes (GST 5%)</span>
          <span>₹{taxesInr}</span>
        </div>
        <div className="flex justify-between font-extrabold text-gray-900 text-sm pt-1 border-t border-dashed border-gray-200">
          <span>Total</span>
          <span className="text-[#ff5200]">₹{totalInr}</span>
        </div>
      </div>
    </div>
  );
}
