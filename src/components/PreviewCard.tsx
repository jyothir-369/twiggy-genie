import React, { useState } from 'react';

export function PreviewCard({ previewData, onConfirm }: { previewData: any; onConfirm: (ack: string[]) => void }) {
  const [acknowledged, setAcknowledged] = useState<string[]>([]);
  const requiresAcks = previewData?.requires_acks || [];
  const total = previewData?.summary?.total_inr || previewData?.total_inr || 0;
  const restaurantName = previewData?.summary?.restaurant?.name_untrusted || previewData?.restaurant_name_untrusted || 'Restaurant';
  const lines = previewData?.summary?.lines || previewData?.lines || [];

  const handleCheckbox = (ack: string) => {
    if (acknowledged.includes(ack)) {
      setAcknowledged(acknowledged.filter(a => a !== ack));
    } else {
      setAcknowledged([...acknowledged, ack]);
    }
  };

  const allAcknowledged = requiresAcks.every((ack: string) => acknowledged.includes(ack));

  return (
    <div className="bg-gradient-to-br from-orange-50 to-amber-50 border border-orange-200 rounded-xl p-4 my-3 shadow-md">
      <div className="flex items-center justify-between border-b border-orange-200 pb-2 mb-3">
        <div>
          <h4 className="font-bold text-orange-900 text-sm">Order Preview — {restaurantName}</h4>
          <p className="text-xs text-orange-700">Review your order before final placement</p>
        </div>
        <span className="text-xs font-extrabold bg-orange-600 text-white px-2.5 py-1 rounded-full">
          ₹{total.toLocaleString('en-IN')}
        </span>
      </div>

      <div className="space-y-1.5 mb-3 text-xs text-gray-700">
        {lines.map((l: any, idx: number) => (
          <div key={idx} className="flex justify-between">
            <span>{l.quantity}x {l.name_untrusted || l.name}</span>
            <span className="font-medium">₹{(l.line_total_inr || (l.unit_price_inr * l.quantity)).toLocaleString('en-IN')}</span>
          </div>
        ))}
        <div className="border-t border-orange-200 pt-1.5 flex justify-between font-semibold text-gray-900">
          <span>Total (incl. delivery & tax)</span>
          <span>₹{total.toLocaleString('en-IN')}</span>
        </div>
      </div>

      {requiresAcks.length > 0 && (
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

      <button
        onClick={() => onConfirm(acknowledged)}
        disabled={requiresAcks.length > 0 && !allAcknowledged}
        className={`w-full py-2.5 rounded-lg text-xs font-bold text-white transition shadow-sm ${
          requiresAcks.length > 0 && !allAcknowledged
            ? 'bg-gray-400 cursor-not-allowed'
            : 'bg-[#ff5200] hover:bg-[#e04800]'
        }`}
      >
        Confirm & Place Order (₹{total.toLocaleString('en-IN')})
      </button>
    </div>
  );
}
