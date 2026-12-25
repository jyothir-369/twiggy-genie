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
  r: {
    acceptingOrders?: any;
    accepting_orders?: any;
    isOpenOverride?: any;
    is_open_override?: any;
    opensMin?: any;
    opens_min?: any;
    closesMin?: any;
    closes_min?: any;
  },
  at: Date = clock.now()
): { open: boolean; reason?: 'CLOSED_FLAG' | 'OUTSIDE_HOURS' | 'NOT_ACCEPTING'; opensAt?: string } {
  const rawAccepting = r.acceptingOrders ?? r.accepting_orders ?? true;
  const rawOverride = r.isOpenOverride ?? r.is_open_override;
  const opensMin = r.opensMin ?? r.opens_min;
  const closesMin = r.closesMin ?? r.closes_min;

  const acceptingOrders = rawAccepting === true || rawAccepting === 1 || rawAccepting === 'true' || rawAccepting === 't';
  const notAccepting = rawAccepting === false || rawAccepting === 0 || rawAccepting === 'false' || rawAccepting === 'f';

  const overrideOpen = rawOverride === true || rawOverride === 1 || rawOverride === 'true' || rawOverride === 't';
  const overrideClosed = rawOverride === false || rawOverride === 0 || rawOverride === 'false' || rawOverride === 'f';

  if (notAccepting) return { open: false, reason: 'NOT_ACCEPTING' };
  if (overrideClosed) return { open: false, reason: 'CLOSED_FLAG' };
  if (overrideOpen || opensMin == null || closesMin == null) return { open: true };

  const m = istMinutesOfDay(at);
  const wraps = closesMin <= opensMin;
  const open = wraps ? (m >= opensMin || m < closesMin) : (m >= opensMin && m < closesMin);
  return open ? { open } : { open, reason: 'OUTSIDE_HOURS', opensAt: fmtMin(opensMin) };
}

export function isRestaurantOpen(r: any, at: Date = clock.now()): boolean {
  return isOpen(r, at).open;
}
