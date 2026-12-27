// Geometry for the park borders map: flat kilometres around one point, which is accurate
// enough over the few hundred kilometres it ever shows. Pure.
import type { LatLon } from "./propagation";
import type { Shape } from "../../server/parks";

export function toKm(centre: LatLon, lat: number, lon: number): { x: number; y: number } {
  return {
    x: (lon - centre.lon) * 111.32 * Math.cos((centre.lat * Math.PI) / 180),
    y: (centre.lat - lat) * 110.57,
  };
}

export function shapePath(centre: LatLon, shape: Shape): string {
  return shape
    .map((ring) => ring.map(([lon, lat], i) => {
      const { x, y } = toKm(centre, lat, lon);
      return `${i ? "L" : "M"}${x.toFixed(3)} ${y.toFixed(3)}`;
    }).join("") + "Z")
    .join("");
}

/** The six-character Maidenhead square holding a point. */
export function latLonToGrid({ lat, lon }: LatLon): string {
  const x = Math.min(359.999999, Math.max(0, lon + 180));
  const y = Math.min(179.999999, Math.max(0, lat + 90));
  const letter = (n: number) => String.fromCharCode(65 + Math.floor(n));
  return letter(x / 20) + letter(y / 10)
    + Math.floor((x % 20) / 2) + Math.floor(y % 10)
    + letter((x % 2) * 12) + letter((y % 1) * 24);
}

/** The corners of a four or six character grid square, to show how precise it is. */
export function gridSquare(grid: string, centre: LatLon, at: LatLon): { x: number; y: number; width: number; height: number } {
  const six = grid.trim().length >= 6;
  const [dLon, dLat] = six ? [1 / 12, 1 / 24] : [2, 1];
  const nw = toKm(centre, at.lat + dLat / 2, at.lon - dLon / 2);
  const se = toKm(centre, at.lat - dLat / 2, at.lon + dLon / 2);
  return { x: nw.x, y: nw.y, width: se.x - nw.x, height: se.y - nw.y };
}
