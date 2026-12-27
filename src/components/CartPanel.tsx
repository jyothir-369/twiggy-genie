'use client';

import React, { useEffect, useState, useRef } from 'react';

export function CartPanel({ onOrderPlaced }: { onOrderPlaced: (orderId: string) => void }) {
  const [cart, setCart] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [unauthorized, setUnauthorized] = useState(false);
  const latestRequestIdRef = useRef(0);

  const fetchCart = async () => {
    const reqId = ++latestRequestIdRef.current;
    setLoading(true);
    try {
      const res = await fetch('/api/cart');
      if (reqId !== latestRequestIdRef.current) return;
      if (res.ok) {
        const data = await res.json();
        if (reqId !== latestRequestIdRef.current) return;
        setCart(data);
        setUnauthorized(false);
      } else if (res.status === 401) {
        if (reqId !== latestRequestIdRef.current) return;
        setUnauthorized(true);
        setCart(null);
      }
    } catch (e) {
      if (reqId !== latestRequestIdRef.current) return;
      console.error('Failed to fetch cart:', e);
    } finally {
      if (reqId === latestRequestIdRef.current) {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchCart();
    const handleCartRefresh = () => {
      fetchCart();
    };
    window.addEventListener('twiggy-cart-refresh', handleCartRefresh);
    return () => {
      window.removeEventListener('twiggy-cart-refresh', handleCartRefresh);
    };
  }, []);

  const handleClear = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/cart', { method: 'DELETE' });
      if (res.ok) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('twiggy-cart-refresh'));
        }
      }
    } catch (e) {
      console.error(e);
    } finally {
      setLoading(false);
    }
  };

  const updateQuantity = async (dishId: string, quantity: number) => {
    try {
      const res = await fetch('/api/cart/items', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dishId, quantity, mode: 'set' }),
      });
      if (res.ok) {
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('twiggy-cart-refresh'));
        }
      }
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
  const deliveryFeePaise = cart.deliveryFeePaise || 0;
  const taxPaise = cart.taxPaise || 0;
  const totalPaise = cart.totalPaise || subtotalPaise;

  const subtotalInr = subtotalPaise / 100;
  const deliveryFeeInr = deliveryFeePaise / 100;
  const taxesInr = taxPaise / 100;
  const totalInr = totalPaise / 100;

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
          <span>Taxes</span>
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
