import crypto from 'crypto';

export function computeCartHash(items: { dishId: string; quantity: number }[], restaurantId: string): string {
  const sorted = [...items].sort((a, b) => a.dishId.localeCompare(b.dishId));
  const payload = JSON.stringify({ restaurantId, items: sorted });
  return crypto.createHash('sha256').update(payload).digest('hex');
}
