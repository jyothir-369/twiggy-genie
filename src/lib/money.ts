export function toPaise(inr: number): number {
  return Math.round(inr * 100);
}

export function toInr(paise: number): number {
  return paise / 100;
}

export function fmt(paise: number): string {
  const inr = toInr(paise);
  return `₹${inr.toLocaleString('en-IN')}`;
}
