// SOTA spots, read through Spothole (https://spothole.app), a public spot aggregator that
// includes summit positions. SOTA's own old feed is retired and its new one needs approval
// for each application. Fetched here rather than in the browser so that, as Spothole's
// conditions of use ask, requests name the software and stay few however many tabs are open.
import type { Express } from "express";
import { vlogSpots } from "./vlog.ts";

const DEFAULT_URL = "https://spothole.app/api/v3/spots?activity=SOTA&max_age=1200";
const CACHE_MS = 60_000;

export interface SotaFeedSpot {
  id: number;
  activatorCallsign: string;
  /** MHz, as the SOTA table expects. */
  frequency: string;
  mode: string;
  associationCode: string;
  summitCode: string;
  /** UTC without the trailing Z, which the browser appends. */
  timeStamp: string;
  latitude?: number;
  longitude?: number;
}

export function toSotaSpots(data: unknown): SotaFeedSpot[] {
  if (!Array.isArray(data)) return [];
  const spots: SotaFeedSpot[] = [];
  for (const s of data) {
    const ref = s?.activity_refs?.find((r: any) => r?.activity === "SOTA");
    const [associationCode, summitCode] = String(ref?.id ?? "").split("/");
    const hz = Number(s?.freq);
    const seconds = Number(s?.time);
    if (s?.qrt || !summitCode || !s.dx_call || !(hz > 0) || !(seconds > 0)) continue;
    const mode = String(s.mode ?? "").toUpperCase();
    spots.push({
      id: parseInt(String(s.id).slice(0, 12), 16),
      activatorCallsign: String(s.dx_call),
      frequency: String(hz / 1_000_000),
      mode: mode === "USB" || mode === "LSB" ? "SSB" : mode,
      associationCode,
      summitCode,
      timeStamp: new Date(seconds * 1000).toISOString().slice(0, -1),
      latitude: ref.latitude ?? undefined,
      longitude: ref.longitude ?? undefined,
    });
  }
  return spots;
}

export function registerSotaSpots(app: Express, version: string, fetchImpl: typeof fetch = fetch) {
  let cached: { at: number; spots: Promise<SotaFeedSpot[]> } | null = null;

  const load = async () => {
    const res = await fetchImpl(process.env.RCW_SOTA_SPOTS_URL ?? DEFAULT_URL, {
      signal: AbortSignal.timeout(15_000),
      headers: { "User-Agent": `RigControlWeb/${version}` },
    });
    if (!res.ok) throw new Error(`Spothole returned HTTP ${res.status}`);
    return toSotaSpots(await res.json());
  };

  app.get("/api/spots/sota", async (_req, res) => {
    // A failure is kept for the same minute, so an outage is not hammered.
    if (!cached || Date.now() - cached.at >= CACHE_MS) cached = { at: Date.now(), spots: load() };
    try {
      res.json(await cached.spots);
    } catch (err) {
      vlogSpots(`SOTA spots unavailable: ${(err as Error).message}`);
      res.status(502).json({ error: "SOTA spots unavailable" });
    }
  });
}
