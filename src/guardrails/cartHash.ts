import crypto from 'crypto';

export function cartHash(x: {
  userId: string;
  restaurantId: string;
  addressId: string;
  totalPaise: number;
  lines: { dishId: string; qty: number; unitPaise: number }[];
}): string {
  const canon = JSON.stringify({
    u: x.userId,
    r: x.restaurantId,
    a: x.addressId,
    t: x.totalPaise,
    l: [...x.lines].sort((p, q) => p.dishId.localeCompare(q.dishId)).map(l => [l.dishId, l.qty, l.unitPaise]),
  });
  return crypto.createHash('sha256').update(canon).digest('hex');
}

export function computeCartHash(items: { dishId: string; quantity: number }[], restaurantId: string): string {
  const sorted = [...items].sort((a, b) => a.dishId.localeCompare(b.dishId));
  const payload = JSON.stringify({ restaurantId, items: sorted });
  return crypto.createHash('sha256').update(payload).digest('hex');
}
