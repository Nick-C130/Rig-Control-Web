// Pure helpers for the Propagation panel: per-band conditions from the hamqsl
// solar data, and the PSK Reporter MQTT feed (https://mqtt.pskreporter.info/).
import type { SolarData } from "../types/solar";

export const PROPAGATION_BANDS = ["160m", "80m", "60m", "40m", "30m", "20m", "17m", "15m", "12m", "10m"] as const;

export type Condition = "Good" | "Fair" | "Poor";

// hamqsl rates bands in pairs and does not cover 160 m or 60 m.
const HAMQSL_GROUP: Record<string, string> = {
  "80m": "80m-40m", "40m": "80m-40m",
  "30m": "30m-20m", "20m": "30m-20m",
  "17m": "17m-15m", "15m": "17m-15m",
  "12m": "12m-10m", "10m": "12m-10m",
};

/** Good/Fair/Poor for one band, or null when the solar data doesn't rate it. */
export function bandCondition(solarData: SolarData | null, band: string, isDay: boolean): Condition | null {
  const group = solarData?.hfBands.find(b => b.name === HAMQSL_GROUP[band]);
  const value = isDay ? group?.day : group?.night;
  return value === "Good" || value === "Fair" || value === "Poor" ? value : null;
}

export interface LatLon { lat: number; lon: number }

const GRID_RE = /^[A-R]{2}[0-9]{2}([A-X]{2})?$/;

export function normalizeGrid(grid: string): string | null {
  const g = grid.trim().toUpperCase();
  return GRID_RE.test(g) ? g : null;
}

export function normalizeCall(call: string): string | null {
  const c = call.trim().toUpperCase();
  // At least one letter and one digit; no MQTT wildcard or topic characters.
  return /^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9/]{3,15}$/.test(c) ? c : null;
}

/** Centre of a 4 or 6 character Maidenhead locator (longer ones are truncated). */
export function gridToLatLon(grid: string): LatLon | null {
  const g = normalizeGrid(grid.trim().slice(0, 6)) ?? normalizeGrid(grid.trim().slice(0, 4));
  if (!g) return null;
  const A = 65;
  let lon = (g.charCodeAt(0) - A) * 20 - 180 + Number(g[2]) * 2;
  let lat = (g.charCodeAt(1) - A) * 10 - 90 + Number(g[3]);
  if (g.length === 6) {
    lon += (g.charCodeAt(4) - A) / 12 + 1 / 24;
    lat += (g.charCodeAt(5) - A) / 24 + 1 / 48;
  } else {
    lon += 1;
    lat += 0.5;
  }
  return { lat, lon };
}

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Whether the sun is above the horizon (approximate, good to about a degree). */
export function isDaylight({ lat, lon }: LatLon, date: Date): boolean {
  const dayOfYear = (date.getTime() - Date.UTC(date.getUTCFullYear(), 0, 0)) / 86_400_000;
  const decl = rad(-23.44) * Math.cos((2 * Math.PI / 365) * (dayOfYear + 10));
  const utcHours = date.getUTCHours() + date.getUTCMinutes() / 60;
  const hourAngle = rad((utcHours - 12) * 15 + lon);
  const sinElevation = Math.sin(rad(lat)) * Math.sin(decl)
    + Math.cos(rad(lat)) * Math.cos(decl) * Math.cos(hourAngle);
  return deg(Math.asin(sinElevation)) > -0.833;
}

export function distanceKm(a: LatLon, b: LatLon): number {
  const h = Math.sin(rad(b.lat - a.lat) / 2) ** 2
    + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Points along the great circle from a to b, including both ends. */
export function greatCircle(a: LatLon, b: LatLon, steps = 48): LatLon[] {
  const d = distanceKm(a, b) / 6371;
  // Identical or antipodal ends have no single great circle.
  if (d < 1e-6 || Math.PI - d < 1e-3) return [a, b];
  const points: LatLon[] = [];
  for (let i = 0; i <= steps; i++) {
    const f = i / steps;
    const wa = Math.sin((1 - f) * d) / Math.sin(d);
    const wb = Math.sin(f * d) / Math.sin(d);
    const x = wa * Math.cos(rad(a.lat)) * Math.cos(rad(a.lon)) + wb * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon));
    const y = wa * Math.cos(rad(a.lat)) * Math.sin(rad(a.lon)) + wb * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon));
    const z = wa * Math.sin(rad(a.lat)) + wb * Math.sin(rad(b.lat));
    points.push({ lat: deg(Math.atan2(z, Math.hypot(x, y))), lon: deg(Math.atan2(y, x)) });
  }
  return points;
}

/** Map x (0-360) for a longitude on a map centred on centerLon. */
export function mapX(lon: number, centerLon: number): number {
  return (((lon - centerLon + 180) % 360) + 360) % 360;
}

/** SVG path for a great circle on that map, broken where it wraps around the edge. */
export function greatCirclePath(a: LatLon, b: LatLon, centerLon: number): string {
  let path = "";
  let prevX: number | null = null;
  for (const p of greatCircle(a, b)) {
    const x = mapX(p.lon, centerLon);
    const cmd = prevX === null || Math.abs(x - prevX) > 180 ? "M" : "L";
    path += `${cmd}${x.toFixed(1)} ${(90 - p.lat).toFixed(1)}`;
    prevX = x;
  }
  return path;
}

export interface Station { call: string | null; grid: string | null }

export interface ReceptionSpot {
  id: string;
  band: string;
  mode: string;
  snr: number | null;
  freq: number;
  time: number; // ms since epoch
  senderCall: string;
  senderGrid: string;
  receiverCall: string;
  receiverGrid: string;
}

/**
 * Topic filters for the station. Levels after pskr/filter/v2 are
 * band/mode/senderCall/receiverCall/senderGrid/receiverGrid/senderDxcc/receiverDxcc;
 * callsign slashes are sent as dots and grids are four characters.
 */
export function pskTopics({ call, grid }: Station): string[] {
  const topics: string[] = [];
  const prefix = "pskr/filter/v2/+/+";
  if (call) {
    const c = call.replace(/\//g, ".");
    topics.push(`${prefix}/${c}/#`, `${prefix}/+/${c}/#`);
  }
  if (grid) {
    const g = grid.slice(0, 4);
    topics.push(`${prefix}/+/+/${g}/#`, `${prefix}/+/+/+/${g}/#`);
  }
  return topics;
}

export function parsePskSpot(payload: string, now = Date.now()): ReceptionSpot | null {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(payload);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== "object") return null;
  const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 20) : "");
  const spot: ReceptionSpot = {
    id: String(raw.sq ?? `${raw.sc}|${raw.rc}|${raw.f}|${raw.t}`),
    band: str(raw.b),
    mode: str(raw.md),
    snr: typeof raw.rp === "number" ? raw.rp : null,
    freq: typeof raw.f === "number" ? raw.f : 0,
    // Never in the future: a receiver with a fast clock must not outlive the age filter.
    time: typeof raw.t === "number" ? Math.min(raw.t * 1000, now) : now,
    senderCall: str(raw.sc).toUpperCase(),
    senderGrid: str(raw.sl).toUpperCase(),
    receiverCall: str(raw.rc).toUpperCase(),
    receiverGrid: str(raw.rl).toUpperCase(),
  };
  return spot.band && spot.senderCall && spot.receiverCall ? spot : null;
}

export type SpotScope = "all" | "mine" | "out" | "in";

/** mine: my callsign at either end. out: sent from my grid. in: heard in my grid. */
export function matchesScope(spot: ReceptionSpot, station: Station, scope: SpotScope): boolean {
  const grid = station.grid?.slice(0, 4);
  switch (scope) {
    case "mine": return !!station.call && (spot.senderCall === station.call || spot.receiverCall === station.call);
    case "out": return !!grid && spot.senderGrid.startsWith(grid);
    case "in": return !!grid && spot.receiverGrid.startsWith(grid);
    default: return true;
  }
}

/** Which end of the path is the far one, seen from this station. */
export function remoteEnd(spot: ReceptionSpot, station: Station): { call: string; grid: string; outbound: boolean } {
  const grid = station.grid?.slice(0, 4);
  const outbound = (!!station.call && spot.senderCall === station.call)
    || (spot.receiverCall !== station.call && !!grid && spot.senderGrid.startsWith(grid));
  return outbound
    ? { call: spot.receiverCall, grid: spot.receiverGrid, outbound }
    : { call: spot.senderCall, grid: spot.senderGrid, outbound };
}
