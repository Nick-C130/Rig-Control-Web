// The offline park list and park borders. Both are downloaded only when asked, kept in
// <dataDir>/parks/, and never refreshed on their own, so they work with no internet and
// cost nothing while idle.
//
// The list is POTA's (api.pota.app). POTA publishes no borders, so those come from the
// Australian Government's protected area database (CAPAD, DCCEEW) and are matched to
// POTA references by name and position. A park with no confident match keeps its point
// only: state forests, for one, are not in CAPAD.
import fs from "fs";
import path from "path";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { distanceKm, gridToLatLon, type LatLon } from "./bandpicker/geo.ts";
import { isParkRef } from "./adif.ts";

export const PARKS_URL = "https://api.pota.app/program/parks/AU";
/** Layers 0 (land) and 1 (marine) of this service are queried at `<url>/<layer>/query`. */
export const CAPAD_URL = "https://gis.environment.gov.au/gispubmap/rest/services/ogc_services/CAPAD/MapServer";
const CAPAD_LAYERS = [0, 1];
export const BORDER_ATTRIBUTION =
  "Borders: CAPAD, © Commonwealth of Australia (DCCEEW). Simplified and approximate.";

const PAGE_SIZE = 200;
const MAX_PAGES = 200;
/** About 50 m: how far the service may move a border while thinning its points. */
const SIMPLIFY_DEGREES = 0.0005;
/** POTA's pin is often at an entrance, so it may sit just outside the gazetted border. */
export const PIN_TOLERANCE_KM = 5;
export const MIN_RADIUS_KM = 10;
export const MAX_RADIUS_KM = 500;
const MAX_MAP_PARKS = 400;
const SEARCH_LIMIT = 12;

export interface Park {
  ref: string;
  name: string;
  lat: number;
  lon: number;
  /** State or territory, e.g. "VIC" (POTA lists several for a park on a boundary). */
  state: string;
}

/** Rings of [lon, lat]; the first is the outline, the rest are holes. */
export type Shape = [number, number][][];

export interface Boundary {
  shapes: Shape[];
  /** [west, south, east, north] */
  box: [number, number, number, number];
}

export interface BorderArea { lat: number; lon: number; radiusKm: number; at: string }

export interface ProtectedArea {
  name: string;
  type: string;
  state: string;
  shapes: Shape[];
}

export interface MapPark extends Park { shapes?: Shape[] }

export interface ParksState {
  listAt: string;
  count: number;
  areas: BorderArea[];
  borderCount: number;
  /** What is downloading now, or "". */
  busy: string;
}

// --- Matching ---

export function normalizeName(name: string): string {
  return name.toLowerCase().replace(/&/g, " and ").replace(/['’]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Victoria's reserve names end in these, e.g. "Noojee B.R". */
const ABBREVIATIONS: Record<string, string> = {
  BR: "Bushland Reserve", SSR: "Streamside Reserve", NCR: "Nature Conservation Reserve",
  WR: "Wildlife Reserve", FR: "Flora Reserve", SR: "Scenic Reserve", FFR: "Flora and Fauna Reserve",
  NFR: "Natural Features Reserve", SP: "State Park",
};

/** A park name with the two sources' different words for one kind of reserve made the same. */
function canonicalName(name: string): string {
  return normalizeName(name)
    .replace(/ nature park$/, " nature reserve")
    .replace(/ historic site historical reserve$/, " historic site");
}

function areaKeys(area: ProtectedArea): { full: string; short: string }[] {
  const abbreviated = /^(.*?) ((?:[A-Z]{1,3}\.)+[A-Z]{0,2})$/.exec(area.name.trim());
  const kind = abbreviated && ABBREVIATIONS[abbreviated[2].replace(/\./g, "")];
  const base = kind ? abbreviated![1] : area.name;
  // Some carry a survey code too ("Selby G193 B.R."), which POTA keeps for some and not others.
  return [...new Set([base, kind ? base.replace(/ [A-Z]\d+$/, "") : base])].map((short) =>
    ({ full: canonicalName(`${short} ${kind || area.type}`), short: canonicalName(short) }));
}

function inRing(ring: [number, number][], at: LatLon): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > at.lat !== yj > at.lat && at.lon < ((xj - xi) * (at.lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** 0 inside the shape, otherwise the distance to its nearest outline segment. */
export function distanceToShapeKm(at: LatLon, shape: Shape): number {
  if (shape.reduce((odd, ring) => odd !== inRing(ring, at), false)) return 0;
  const kx = 111.32 * Math.cos((at.lat * Math.PI) / 180);
  const ky = 110.57;
  let best = Infinity;
  for (const ring of shape) {
    for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - at.lon) * kx, ay = (ring[i - 1][1] - at.lat) * ky;
      const dx = (ring[i][0] - at.lon) * kx - ax, dy = (ring[i][1] - at.lat) * ky - ay;
      const len = dx * dx + dy * dy;
      const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}

export function boundingBox(shapes: Shape[]): [number, number, number, number] {
  const box: [number, number, number, number] = [180, 90, -180, -90];
  for (const shape of shapes) {
    for (const [lon, lat] of shape[0] ?? []) {
      box[0] = Math.min(box[0], lon);
      box[1] = Math.min(box[1], lat);
      box[2] = Math.max(box[2], lon);
      box[3] = Math.max(box[3], lat);
    }
  }
  return box;
}

/**
 * Borders for the parks that match a protected area with confidence: the same name (with
 * or without the reserve type), in the same state, at or very near POTA's pin. Anything
 * less gets no border rather than a guessed one.
 */
export function matchBoundaries(parks: Park[], areas: ProtectedArea[]): Record<string, Boundary> {
  const byName = new Map<string, { full: boolean; area: ProtectedArea }[]>();
  const add = (key: string, full: boolean, area: ProtectedArea) => {
    if (!key) return;
    const list = byName.get(key);
    if (list) list.push({ full, area });
    else byName.set(key, [{ full, area }]);
  };
  for (const area of areas) {
    for (const { full, short } of areaKeys(area)) {
      add(full, true, area);
      if (short !== full) add(short, false, area);
    }
  }

  const out: Record<string, Boundary> = {};
  for (const park of parks) {
    const near = (byName.get(canonicalName(park.name)) ?? []).filter(({ area }) =>
      (!area.state || !park.state || park.state.split(",").includes(area.state))
      && area.shapes.some((s) => distanceToShapeKm(park, s) <= PIN_TOLERANCE_KM));
    const exact = near.filter((c) => c.full);
    let chosen = exact.length ? exact : near;
    // A bare name shared by two kinds of reserve could be either.
    if (!exact.length && new Set(chosen.map((c) => c.area.type)).size > 1) chosen = [];
    if (!chosen.length) continue;
    const shapes = chosen.flatMap((c) => c.area.shapes);
    out[park.ref] = { shapes, box: boundingBox(shapes) };
  }
  return out;
}

// --- Parsing the two feeds ---

export function parseParkList(data: unknown): Park[] {
  if (!Array.isArray(data)) return [];
  const out: Park[] = [];
  for (const p of data) {
    const ref = String(p?.reference ?? "").toUpperCase();
    const lat = Number(p?.latitude), lon = Number(p?.longitude);
    if (!isParkRef(ref) || p?.latitude == null || p?.longitude == null) continue;
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const state = String(p?.locationDesc ?? "").split(",").map((s) => s.trim().replace(/^[A-Z0-9]{1,3}-/, "")).join(",");
    out.push({ ref, name: String(p?.name ?? "").slice(0, 120), lat, lon, state });
  }
  return out;
}

export function parseAreas(data: any): ProtectedArea[] {
  const out: ProtectedArea[] = [];
  for (const f of data?.features ?? []) {
    const g = f?.geometry;
    const polygons: number[][][][] = g?.type === "Polygon" ? [g.coordinates] : g?.type === "MultiPolygon" ? g.coordinates : [];
    const shapes = polygons.map((rings) =>
      rings.map((ring) => ring.map(([lon, lat]) => [round(lon), round(lat)] as [number, number])));
    if (!shapes.length) continue;
    const p = f.properties ?? {};
    out.push({ name: String(p.NAME ?? ""), type: String(p.TYPE ?? ""), state: String(p.STATE ?? ""), shapes });
  }
  return out;
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;

/** [west, south, east, north] of a circle round a point. */
export function areaBox(at: LatLon, radiusKm: number): [number, number, number, number] {
  const dLat = radiusKm / 110.57;
  const dLon = radiusKm / (111.32 * Math.max(0.1, Math.cos((at.lat * Math.PI) / 180)));
  return [round(at.lon - dLon), round(at.lat - dLat), round(at.lon + dLon), round(at.lat + dLat)];
}

export function searchParks(parks: Park[], query: string, from: LatLon | null): Park[] {
  const words = normalizeName(query).split(" ").filter(Boolean);
  if (words.join("").length < 3) return [];
  const ref = query.trim().toUpperCase();
  const hits = parks.filter((p) => {
    if (p.ref.startsWith(ref)) return true;
    const name = ` ${normalizeName(p.name)}`;
    return words.every((w) => name.includes(` ${w}`));
  });
  if (from) hits.sort((a, b) => distanceKm(from, a) - distanceKm(from, b));
  return hits.slice(0, SEARCH_LIMIT);
}

// --- Storage and downloads ---

interface ListFile { at: string; parks: Park[] }
interface BorderFile { areas: BorderArea[]; parks: Record<string, Boundary> }

export function createParks(ctx: ServerContext, dataDir: string, fetchImpl: typeof fetch = fetch) {
  const dir = path.join(dataDir, "parks");
  const listFile = path.join(dir, "list.json");
  const borderFile = path.join(dir, "borders.json");
  const parksUrl = process.env.RCW_PARKS_URL ?? PARKS_URL;
  const capadUrl = process.env.RCW_CAPAD_URL ?? CAPAD_URL;
  let list: ListFile | null = null;
  let borders: BorderFile | null = null;
  let busy = "";

  // Read on first use: nothing is loaded for someone who never downloads parks.
  const read = <T>(file: string, empty: T): T => {
    try {
      return JSON.parse(fs.readFileSync(file, "utf8")) as T;
    } catch {
      return empty;
    }
  };
  const getList = () => (list ??= read<ListFile>(listFile, { at: "", parks: [] }));
  const getBorders = () => (borders ??= read<BorderFile>(borderFile, { areas: [], parks: {} }));
  const write = (file: string, data: unknown) => {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(data));
    fs.renameSync(`${file}.tmp`, file);
  };

  const state = (): ParksState => ({
    listAt: getList().at,
    count: getList().parks.length,
    areas: getBorders().areas,
    borderCount: Object.keys(getBorders().parks).length,
    busy,
  });
  const broadcast = () => {
    for (const id of ctx.authenticatedSockets.keys()) ctx.io.to(id).emit("parks:state", state());
  };

  const fetchJson = async (url: string, init?: RequestInit): Promise<any> => {
    let res: Response;
    try {
      res = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(90_000) });
    } catch {
      throw new Error("Could not reach the server. Are you online?");
    }
    if (!res.ok) throw new Error(`The server answered HTTP ${res.status}`);
    const data: any = await res.json();
    if (data?.error) throw new Error(`The server refused the request: ${data.error.message ?? "unknown error"}`);
    return data;
  };

  const exclusive = async <T>(what: string, job: () => Promise<T>): Promise<T> => {
    if (busy) throw new Error("A park download is already running");
    busy = what;
    broadcast();
    try {
      return await job();
    } finally {
      busy = "";
      broadcast();
    }
  };

  const downloadList = () => exclusive("Downloading the park list…", async () => {
    const parks = parseParkList(await fetchJson(parksUrl));
    if (!parks.length) throw new Error("POTA sent no parks");
    const next = { at: new Date().toISOString(), parks };
    write(listFile, next);
    list = next;
    return { ok: true, count: parks.length };
  });

  /** Where "AU-0001" or a grid square is, or null. */
  const locate = (place: string): LatLon | null => {
    const value = place.trim().toUpperCase();
    return isParkRef(value) ? getList().parks.find((p) => p.ref === value) ?? null : gridToLatLon(value);
  };

  const downloadAreas = async (layer: number, box: number[]): Promise<ProtectedArea[]> => {
    const areas: ProtectedArea[] = [];
    // Counted from what came back: the service may return fewer than asked for.
    let offset = 0;
    for (let page = 0; ; page++) {
      if (page >= MAX_PAGES) throw new Error("Too many borders. Try a smaller distance.");
      const body = new URLSearchParams({
        where: "1=1",
        geometry: box.join(","),
        geometryType: "esriGeometryEnvelope",
        inSR: "4326",
        spatialRel: "esriSpatialRelIntersects",
        outFields: "NAME,TYPE,STATE",
        returnGeometry: "true",
        outSR: "4326",
        maxAllowableOffset: String(SIMPLIFY_DEGREES),
        geometryPrecision: "5",
        orderByFields: "OBJECTID",
        resultOffset: String(offset),
        resultRecordCount: String(PAGE_SIZE),
        f: "geojson",
      });
      const data = await fetchJson(`${capadUrl}/${layer}/query`, { method: "POST", body });
      if (!Array.isArray(data?.features)) throw new Error("The border server sent something unexpected");
      areas.push(...parseAreas(data));
      offset += data.features.length;
      const more = data.exceededTransferLimit ?? data.properties?.exceededTransferLimit;
      if (!data.features.length || !(more || data.features.length === PAGE_SIZE)) return areas;
    }
  };

  const downloadBorders = (place: string, radius: number) => exclusive("Downloading park borders…", async () => {
    if (!getList().parks.length) throw new Error("Download the park list first");
    const at = locate(place);
    if (!at) throw new Error("Give a park reference from the list, or a grid square");
    const radiusKm = Math.min(MAX_RADIUS_KM, Math.max(MIN_RADIUS_KM, Math.round(radius) || 100));
    const box = areaBox(at, radiusKm);
    const areas: ProtectedArea[] = [];
    for (const layer of CAPAD_LAYERS) areas.push(...await downloadAreas(layer, box));

    const [west, south, east, north] = box;
    const inBox = getList().parks.filter((p) => p.lon >= west && p.lon <= east && p.lat >= south && p.lat <= north);
    const found = matchBoundaries(inBox, areas);
    const old = getBorders();
    const parks = { ...old.parks };
    for (const p of inBox) delete parks[p.ref];
    Object.assign(parks, found);
    const area = { lat: at.lat, lon: at.lon, radiusKm, at: new Date().toISOString() };
    const others = old.areas.filter((a) => distanceKm(a, at) > 1);
    const next = { areas: [...others, area], parks };
    write(borderFile, next);
    borders = next;
    return { ok: true, parks: inBox.length, matched: Object.keys(found).length };
  });

  /** The parks within `radiusKm` of a point, nearest first, with any borders held. */
  const map = (at: LatLon, radiusKm: number): MapPark[] => {
    const [west, south, east, north] = areaBox(at, radiusKm);
    const held = getBorders().parks;
    const found: { park: MapPark; km: number }[] = [];
    for (const p of getList().parks) {
      const b = held[p.ref];
      const overlaps = b
        ? b.box[0] <= east && b.box[2] >= west && b.box[1] <= north && b.box[3] >= south
        : p.lon >= west && p.lon <= east && p.lat >= south && p.lat <= north;
      if (overlaps) found.push({ park: b ? { ...p, shapes: b.shapes } : p, km: distanceKm(at, p) });
    }
    return found.sort((a, b) => a.km - b.km).slice(0, MAX_MAP_PARKS).map((f) => f.park);
  };

  const register = (socket: Socket) => {
    const on = (event: string, handler: (data: any) => unknown, adminOnly = false) => {
      socket.on(event, async (data: any, ack?: (reply: unknown) => void) => {
        const session = ctx.authenticatedSockets.get(socket.id);
        let result: unknown;
        if (!session) result = { ok: false, error: "Not signed in" };
        else if (adminOnly && session.role !== "admin") result = { ok: false, error: "Only an admin can download parks" };
        else {
          try {
            result = await handler(data);
          } catch (e: any) {
            result = { ok: false, error: e?.message ?? String(e) };
          }
        }
        if (typeof ack === "function") ack(result);
      });
    };

    on("parks:get-state", () => ({ ok: true, ...state() }));
    on("parks:download-list", downloadList, true);
    on("parks:download-borders", (d) => downloadBorders(String(d?.place ?? ""), Number(d?.radiusKm)), true);
    on("parks:lookup", (d) => {
      const ref = String(d?.ref ?? "").trim().toUpperCase();
      return { ok: true, park: getList().parks.find((p) => p.ref === ref) ?? null };
    });
    on("parks:search", (d) => ({
      ok: true,
      parks: searchParks(getList().parks, String(d?.query ?? "").slice(0, 80), gridToLatLon(String(d?.grid ?? ""))),
    }));
    on("parks:map", (d) => {
      const at = locate(String(d?.place ?? ""));
      if (!at) return { ok: false, error: "Set your park or grid to see the parks around you" };
      const radiusKm = Math.min(MAX_RADIUS_KM, Math.max(1, Number(d?.radiusKm) || 20));
      return { ok: true, centre: { lat: at.lat, lon: at.lon }, parks: map(at, radiusKm) };
    });
  };

  return { register, state, downloadList, downloadBorders, map };
}
