import { haversineDistanceKm } from './geo';

const COURIER_KMH = 20; // average urban speed
const HANDOFF_MIN = 5;  // pickup + drop buffer

export function travelMin(km: number) {
  return Math.ceil((km / COURIER_KMH) * 60) + HANDOFF_MIN;
}

export function etaMin(prepMin: number, km: number) {
  return prepMin + travelMin(km);
}

export function calculateEtaMinutes(
  restLat: number,
  restLng: number,
  addrLat: number,
  addrLng: number,
  prepMin: number = 20
): { distanceKm: number; etaMinutes: number } {
  const distanceKm = haversineDistanceKm(restLat, restLng, addrLat, addrLng);
  const etaMinutes = etaMin(prepMin, distanceKm);
  return {
    distanceKm: Math.round(distanceKm * 10) / 10,
    etaMinutes,
  };
}
