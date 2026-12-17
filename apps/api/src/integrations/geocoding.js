// MOCK geocoder (no paid API). Known Chandigarh-tricity localities resolve to fixed points;
// anything else gets a deterministic point inside the city bbox. Results say so.
import crypto from 'node:crypto';

const KNOWN = {
  'sector 17': [30.7398, 76.7827], 'sector 22': [30.7334, 76.7797], 'sector 35': [30.7225, 76.7570],
  'sector 43': [30.7196, 76.7495], 'industrial area': [30.7046, 76.8013], 'mohali phase 7': [30.7106, 76.7196],
  'mohali phase 11': [30.6866, 76.7316], 'panchkula sector 5': [30.6947, 76.8606], 'zirakpur': [30.6425, 76.8173],
  'manimajra': [30.7224, 76.8381], 'elante mall': [30.7056, 76.8013], 'pgimer': [30.7650, 76.7750],
};

export function geocode(address) {
  if (typeof address !== 'string' || address.trim().length < 3) return null;
  const a = address.toLowerCase();
  const hit = Object.keys(KNOWN).find((k) => a.includes(k));
  if (hit) return { lat: KNOWN[hit][0], lng: KNOWN[hit][1], precision: 'locality', provider: 'mock-geocoder' };
  const h = crypto.createHash('sha256').update(a).digest();
  return { lat: 30.68 + (h[0] / 255) * 0.09, lng: 76.72 + (h[1] / 255) * 0.14, precision: 'approximate', provider: 'mock-geocoder' };
}
