import { clock } from '@/lib/clock';

export function istMinutesOfDay(date: Date): number {
  const formatter = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: 'numeric',
    minute: 'numeric',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const hour = parseInt(parts.find(p => p.type === 'hour')?.value || '0', 10);
  const minute = parseInt(parts.find(p => p.type === 'minute')?.value || '0', 10);
  return hour * 60 + minute;
}

export function fmtMin(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function isOpen(
  r: { acceptingOrders?: boolean | null; isOpenOverride?: boolean | null; opensMin?: number | null; closesMin?: number | null },
  at: Date = clock.now()
): { open: boolean; reason?: 'CLOSED_FLAG' | 'OUTSIDE_HOURS' | 'NOT_ACCEPTING'; opensAt?: string } {
  if (r.acceptingOrders === false) return { open: false, reason: 'NOT_ACCEPTING' };
  if (r.isOpenOverride === false) return { open: false, reason: 'CLOSED_FLAG' };
  if (r.isOpenOverride === true || r.opensMin == null || r.closesMin == null) return { open: true };
  const m = istMinutesOfDay(at);
  const wraps = r.closesMin <= r.opensMin;
  const open = wraps ? (m >= r.opensMin || m < r.closesMin) : (m >= r.opensMin && m < r.closesMin);
  return open ? { open } : { open, reason: 'OUTSIDE_HOURS', opensAt: fmtMin(r.opensMin) };
}

export function isRestaurantOpen(r: any, at: Date = clock.now()): boolean {
  return isOpen(r, at).open;
}
