// How far away a spotted station is from the selected station location. Pure.
import { approximateLocation } from "./contactMap";
import { distanceKm, gridToLatLon, type LatLon } from "./propagation";

export interface SpotRange {
  km: number;
  /** True when only the callsign says roughly where they are. */
  approximate: boolean;
}

export interface SpotPlace {
  call: string;
  latitude?: number | string | null;
  longitude?: number | string | null;
  grid?: string | null;
}

function coordinates(latitude: SpotPlace["latitude"], longitude: SpotPlace["longitude"]): LatLon | null {
  if (latitude == null || longitude == null || latitude === "" || longitude === "") return null;
  const lat = Number(latitude);
  const lon = Number(longitude);
  // 0,0 is what a feed sends for "unknown".
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (lat !== 0 || lon !== 0) ? { lat, lon } : null;
}

/** Null when we have no location of our own, or nothing at all to place them by. */
export function spotRange(home: LatLon | null, place: SpotPlace): SpotRange | null {
  if (!home) return null;
  const exact = coordinates(place.latitude, place.longitude) ?? gridToLatLon(place.grid ?? "");
  const at = exact ?? approximateLocation(place.call);
  return at ? { km: Math.round(distanceKm(home, at)), approximate: !exact } : null;
}

export function formatRange(range: SpotRange | null): string {
  return range ? `${range.approximate ? "~" : ""}${range.km} km` : "–";
}

/** Nearest first (or farthest first); stations with no range go last either way, newest first. */
export function sortByRange<T>(
  spots: T[],
  rangeOf: (spot: T) => SpotRange | null,
  timeMs: (spot: T) => number,
  dir: "asc" | "desc",
): T[] {
  const ranged = spots.map((spot) => ({ spot, km: rangeOf(spot)?.km ?? null }));
  ranged.sort((a, b) => {
    if (a.km !== b.km) {
      if (a.km === null) return 1;
      if (b.km === null) return -1;
      return dir === "asc" ? a.km - b.km : b.km - a.km;
    }
    return timeMs(b.spot) - timeMs(a.spot);
  });
  return ranged.map((r) => r.spot);
}
