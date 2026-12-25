'use client';

import React, { useState, useEffect } from 'react';

export function PreviewCard({ previewData, onConfirm, onChange }: { previewData: any; onConfirm: (ack: string[]) => void; onChange?: () => void }) {
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const summary = previewData?.summary || previewData;
  const requiresAcks = previewData?.requires_acks || previewData?.requiresAcks || [];
  const total = summary?.total_inr || summary?.totalInr || 0;
  const subtotal = summary?.subtotal_inr || summary?.subtotalInr || 0;
  const deliveryFee = summary?.delivery_fee_inr || summary?.deliveryFeeInr || 0;
  const taxes = summary?.taxes_inr || summary?.taxesInr || 0;
  const etaMin = summary?.eta_min || summary?.etaMin || 30;
  const address = summary?.address;
  const restaurantName = summary?.restaurant?.name_untrusted || summary?.restaurantName || 'Restaurant';
  const lines = summary?.lines || [];

  const expiresAtValue = previewData?.expires_at || previewData?.expiresAt || summary?.expires_at || summary?.expiresAt;

  const getRemainingTime = () => {
    if (expiresAtValue) {
      const targetTime = new Date(expiresAtValue).getTime();
      if (!isNaN(targetTime)) {
        return Math.max(0, Math.floor((targetTime - Date.now()) / 1000));
      }
    }
    const expiresInS = previewData?.expires_in_s ?? previewData?.expiresInS ?? 600;
    return expiresInS;
  };

  const [timeLeft, setTimeLeft] = useState<number>(getRemainingTime);

  useEffect(() => {
    setTimeLeft(getRemainingTime());
    const timer = setInterval(() => {
      setTimeLeft(getRemainingTime());
    }, 1000);
    return () => clearInterval(timer);
  }, [expiresAtValue, previewData]);

  const isExpired = timeLeft <= 0;

  const handleCheckbox = (ack: string) => {
    if (acknowledged.includes(ack)) {
      setAcknowledged(acknowledged.filter(a => a !== ack));
    } else {
      setAcknowledged([...acknowledged, ack]);
    }
  };

  const allAcknowledged = requiresAcks.every((ack: string) => acknowledged.includes(ack));

  const formatTime = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${m}:${s < 10 ? '0' : ''}${s}`;
  };

  return (
    <div className="bg-gradient-to-br from-orange-50 to-amber-50 border border-orange-200 rounded-xl p-4 my-3 shadow-md">
      <div className="flex items-center justify-between border-b border-orange-200 pb-2 mb-3">
        <div>
          <h4 className="font-bold text-orange-900 text-sm">Order Preview — {restaurantName}</h4>
          <p className="text-xs text-orange-700">
            ETA: <span className="font-semibold">{etaMin} mins</span> | Expires in: <span className={`font-mono font-bold ${isExpired ? 'text-red-600' : 'text-orange-800'}`}>{formatTime(timeLeft)}</span>
          </p>
        </div>
        <span className="text-xs font-extrabold bg-orange-600 text-white px-2.5 py-1 rounded-full">
          ₹{total.toLocaleString('en-IN')}
        </span>
      </div>

      {address && (
        <div className="bg-white/60 border border-orange-100 rounded-lg p-2 mb-3 text-[11px] text-gray-700">
          <span className="font-semibold text-gray-900">Delivery Address:</span> {address.line1}, {address.city}
        </div>
      )}

      <div className="space-y-1.5 mb-3 text-xs text-gray-700">
        {lines.map((l: any, idx: number) => (
          <div key={idx} className="flex justify-between">
            <span>{l.quantity}x {l.name_untrusted || l.name}</span>
            <span className="font-medium">₹{(l.line_total_inr || (l.unit_price_inr * l.quantity)).toLocaleString('en-IN')}</span>
          </div>
        ))}
        <div className="border-t border-orange-200 pt-2 space-y-1 text-[11px] text-gray-600">
          <div className="flex justify-between"><span>Subtotal</span><span>₹{subtotal.toLocaleString('en-IN')}</span></div>
          <div className="flex justify-between"><span>Delivery Fee</span><span>₹{deliveryFee.toLocaleString('en-IN')}</span></div>
          <div className="flex justify-between"><span>Taxes</span><span>₹{taxes.toLocaleString('en-IN')}</span></div>
        </div>
        <div className="border-t border-orange-200 pt-1.5 flex justify-between font-semibold text-gray-900 text-xs">
          <span>Total</span>
          <span>₹{total.toLocaleString('en-IN')}</span>
        </div>
      </div>

      {isExpired && (
        <div className="bg-red-50 border border-red-200 text-red-800 text-xs p-2.5 rounded-lg mb-3 font-semibold text-center">
          ⚠️ Preview expired. Please request a fresh preview from Genie.
        </div>
      )}

      {requiresAcks.length > 0 && !isExpired && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-2.5 mb-3 text-xs text-red-800 space-y-2">
          <p className="font-bold">⚠️ Special Confirmation Required:</p>
          {requiresAcks.map((ack: string) => (
            <label key={ack} className="flex items-center space-x-2 cursor-pointer">
              <input
                type="checkbox"
                checked={acknowledged.includes(ack)}
                onChange={() => handleCheckbox(ack)}
                className="rounded border-red-300 text-orange-600 focus:ring-orange-500"
              />
              <span>
                {ack === 'HIGH_VALUE' ? 'High value order (≥ ₹2,000)' : 'Order exceeds default budget cap'}
              </span>
            </label>
          ))}
        </div>
      )}

      <div className="flex space-x-2">
        {onChange && (
          <button
            onClick={onChange}
            className="flex-1 bg-white hover:bg-gray-50 text-gray-700 border border-gray-300 py-2.5 rounded-lg text-xs font-bold transition shadow-sm"
          >
            Change Order
          </button>
        )}
        <button
          onClick={() => onConfirm(acknowledged)}
          disabled={isExpired || (requiresAcks.length > 0 && !allAcknowledged)}
          className={`flex-1 py-2.5 rounded-lg text-xs font-bold text-white transition shadow-sm ${
            isExpired || (requiresAcks.length > 0 && !allAcknowledged)
              ? 'bg-gray-400 cursor-not-allowed'
              : 'bg-[#ff5200] hover:bg-[#e04800]'
          }`}
        >
          {isExpired ? 'Expired' : `Confirm & Place (₹{total.toLocaleString('en-IN')})`}
        </button>
      </div>
    </div>
  );
}
