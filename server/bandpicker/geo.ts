// Locator maths for the band picker. Kept under server/ because the headless
// packages ship server/ without src/.

export interface LatLon { lat: number; lon: number }

/** Centre of a 4 or 6 character Maidenhead locator, or null if it isn't one. */
export function gridToLatLon(grid: string): LatLon | null {
  const g = grid.trim().toUpperCase();
  const m = /^([A-R])([A-R])([0-9])([0-9])(?:([A-X])([A-X]))?/.exec(g);
  if (!m) return null;
  const at = (c: string) => c.charCodeAt(0) - 65;
  let lon = at(m[1]) * 20 - 180 + Number(m[3]) * 2;
  let lat = at(m[2]) * 10 - 90 + Number(m[4]);
  if (m[5]) {
    lon += at(m[5]) / 12 + 1 / 24;
    lat += at(m[6]) / 24 + 1 / 48;
  } else {
    lon += 1;
    lat += 0.5;
  }
  return { lat, lon };
}

export function distanceKm(a: LatLon, b: LatLon): number {
  const rad = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}
