export const deliveryFeePaise = (km: number) => 2000 + Math.round(km * 500);   // ₹20 + ₹5/km
export const taxPaise = (subtotal: number) => Math.round(subtotal * 0.05);     // 5% GST
