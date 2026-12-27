// Where each logged contact is, and how far to zoom the activation map. Pure.
import { lookupCountry, normalizeCallsign } from "../ft8Callsign";
import { gridToLatLon, greatCircle, mapX, type LatLon } from "./propagation";

export interface PlacedContact {
  call: string;
  at: LatLon;
  /** True when only the callsign says roughly where they are. */
  approximate: boolean;
  /** The grid square they were placed by, when one is known. */
  grid?: string;
  /** The report I gave them and the one they gave me, for the map's styling. */
  rstSent?: string;
  rstRcvd?: string;
}

// Rough centres for stations that gave no grid or park, so the map still works with no
// internet. Most hunters heard from Australia are in this list.
const VK_AREAS: Record<string, [number, number]> = {
  "1": [-35.3, 149.1], "2": [-33.3, 148.5], "3": [-37.2, 144.8], "4": [-23.5, 147.0],
  "5": [-34.0, 138.5], "6": [-31.5, 117.5], "7": [-42.0, 146.6], "8": [-19.5, 133.5],
  "9": [-12.0, 105.0],
};

export const COUNTRY_CENTRES: Record<string, [number, number]> = {
  "Australia": [-25.3, 134.5], "New Zealand": [-41.0, 173.0], "United States": [39.0, -98.0],
  "Canada": [55.0, -100.0], "Japan": [36.0, 138.0], "China": [34.0, 108.0], "Indonesia": [-4.0, 115.0],
  "Philippines": [13.0, 122.0], "South Korea": [36.5, 128.0], "Taiwan": [23.7, 121.0],
  "Thailand": [15.0, 101.0], "West Malaysia": [3.5, 102.0], "East Malaysia": [3.0, 114.0],
  "India": [22.0, 79.0], "England": [52.5, -1.5], "Scotland": [56.8, -4.2], "Germany": [51.0, 10.0],
  "France": [46.5, 2.5], "Italy": [42.5, 12.5], "Spain": [40.0, -3.5], "Netherlands": [52.2, 5.3],
  "Poland": [52.0, 19.0], "Russia": [56.0, 40.0], "Asiatic Russia": [60.0, 90.0],
  "Brazil": [-12.0, -50.0], "Argentina": [-35.0, -64.0], "Chile": [-33.0, -71.0],
  "South Africa": [-30.0, 25.0], "Fiji": [-17.8, 178.0], "Papua New Guinea": [-6.5, 145.0],
  "New Caledonia": [-21.3, 165.5], "Hawaii": [20.8, -156.3],
};

export function approximateLocation(call: string): LatLon | null {
  const token = normalizeCallsign(call);
  if (!token) return null;
  const vk = /^(?:VK|AX|VI)([1-9])/.exec(token);
  const centre = vk ? VK_AREAS[vk[1]] : COUNTRY_CENTRES[lookupCountry(token)?.country ?? ""];
  return centre ? { lat: centre[0], lon: centre[1] } : null;
}

/** A grid if we have one (theirs, or their park's), otherwise a guess from the callsign. */
export function placeContact(call: string, grid: string): PlacedContact | null {
  const exact = gridToLatLon(grid);
  if (exact) return { call, at: exact, approximate: false, grid: grid.trim().toUpperCase() };
  const guess = approximateLocation(call);
  return guess ? { call, at: guess, approximate: true } : null;
}

export interface MapView { x: number; y: number; width: number; height: number }

const MIN_WIDTH = 6; // degrees; the bundled coastline is too coarse to go closer
const PADDING = 1.3;

/**
 * The part of the 360x180 map (x = degrees east of centre - 180) that holds every path
 * from `home` to `ends`, at 2:1 and never wider than the world.
 */
export function fitView(home: LatLon | null, ends: LatLon[]): MapView {
  const centre = home?.lon ?? 0;
  const points = home ? ends.flatMap((end) => greatCircle(home, end)).concat(home) : ends;
  if (points.length === 0) return { x: 0, y: 0, width: 360, height: 180 };
  const xs = points.map((p) => mapX(p.lon, centre));
  const ys = points.map((p) => 90 - p.lat);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const width = Math.min(360, Math.max(MIN_WIDTH, (maxX - minX) * PADDING, (maxY - minY) * PADDING * 2));
  const height = width / 2;
  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), max);
  return {
    x: clamp((minX + maxX) / 2 - width / 2, 360 - width),
    y: clamp((minY + maxY) / 2 - height / 2, 180 - height),
    width,
    height,
  };
}
