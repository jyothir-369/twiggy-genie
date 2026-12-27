export function haversineDistanceKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371; // Earth radius in km
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function toRad(deg: number): number {
  return deg * (Math.PI / 180);
}

export const SUPPORTED_CITIES = ['Bengaluru', 'Mumbai', 'Delhi', 'Hyderabad', 'Chennai', 'Pune'] as const;

export const CITY_COORDINATES: Record<string, { lat: number; lng: number }> = {
  'Bengaluru': { lat: 12.9716, lng: 77.5946 },
  'Mumbai': { lat: 19.0760, lng: 72.8777 },
  'Delhi': { lat: 28.6139, lng: 77.2090 },
  'Hyderabad': { lat: 17.3850, lng: 78.4867 },
  'Chennai': { lat: 13.0827, lng: 80.2707 },
  'Pune': { lat: 18.5204, lng: 73.8567 },
  'Gurugram': { lat: 28.4595, lng: 77.0266 },
};

export function getCoordinatesForCity(city: string): { lat: number; lng: number } | null {
  const resolved = resolveCity(city);
  return CITY_COORDINATES[resolved] || null;
}

export const CITY_ALIASES: Record<string, string> = {
  'bangalore': 'Bengaluru',
  'bengaluru': 'Bengaluru',
  'mumbai': 'Mumbai',
  'bombay': 'Mumbai',
  'delhi': 'Delhi',
  'new delhi': 'Delhi',
  'gurgaon': 'Gurugram',
  'gurugram': 'Gurugram',
  'hyderabad': 'Hyderabad',
  'chennai': 'Chennai',
  'pune': 'Pune',
};

export function resolveCity(raw: any): string {
  if (!raw) return 'Bengaluru';
  if (typeof raw === 'object' && raw !== null) {
    raw = raw.city || raw.query || 'Bengaluru';
  }
  if (typeof raw !== 'string') return 'Bengaluru';
  const norm = raw.trim().toLowerCase();
  return CITY_ALIASES[norm] || raw.trim();
}
