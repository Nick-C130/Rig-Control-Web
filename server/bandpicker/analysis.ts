// Stage 0 summary of recorded sessions. Nothing here is learned or stored: it is
// recomputed from the raw records each time, so a lopsided set of recordings
// (one antenna only, say) can't leave anything biased behind. A setup is only
// ever compared with other stations heard by the same receiver, never with
// another of your antennas.
import { distanceKm, gridToLatLon, type LatLon } from "./geo.ts";
import type { PskSpot } from "../pskReporter.ts";
import type { BandResult, Session, SessionRecord, Setup, SetupResult, Summary } from "./types.ts";

export const RADII_KM = [500, 1000, 2000];
export const DEFAULT_RADIUS_KM = 1000;
export const GATE_RECEIVERS = 10;
const PEAK_WINDOW_MS = 15 * 60_000;
const PAIR_WINDOW_MS = 5 * 60_000;
const TX_SLACK_MS = 30_000;
const MIN_FOR_SCATTER = 5;
const BANDS = ["160m", "80m", "60m", "40m", "30m", "20m", "17m", "15m", "12m", "10m"];

/** The call without prefixes or suffixes such as /P. */
export function baseCall(call: string): string {
  return call.toUpperCase().split("/").reduce((a, b) => (/[0-9]/.test(b) && b.length > a.length ? b : a), "") || call;
}

export const spotTime = (s: PskSpot) => s.txTime ?? s.time;

export function median(values: number[]): number | null {
  if (!values.length) return null;
  const v = [...values].sort((a, b) => a - b);
  const mid = v.length >> 1;
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Scaled median absolute deviation: a standard deviation that shrugs off outliers. */
export function spread(values: number[]): number | null {
  if (values.length < MIN_FOR_SCATTER) return null;
  const m = median(values)!;
  return 1.4826 * median(values.map(v => Math.abs(v - m)))!;
}

const setupKey = (s: Setup, grid: string) =>
  [s.antenna, s.hang.trim().toLowerCase(), s.powerW, grid.slice(0, 4)].join("|");

interface At { key: string; setup: Setup; grid: string }

/** Which setup and grid were in force at a time. Reports arrive minutes late, so this goes by their time. */
function timeline(records: SessionRecord[]) {
  const steps: { at: number; setup: Setup; grid: string }[] = [];
  let setup: Setup | null = null;
  let grid = "";
  let call = "";
  let start = 0;
  for (const r of records) {
    if (r.k === "start") {
      setup = { antenna: r.antenna, hang: r.hang, powerW: r.powerW };
      grid = r.grid;
      call = r.call;
      start = r.at;
    } else if (r.k === "setup") {
      setup = { antenna: r.antenna, hang: r.hang, powerW: r.powerW };
    } else if (r.k === "grid") {
      grid = r.grid;
    } else continue;
    if (setup) steps.push({ at: r.at, setup, grid });
  }
  const at = (time: number): At | null => {
    let found = steps[0];
    for (const step of steps) if (step.at <= time) found = step;
    return found ? { key: setupKey(found.setup, found.grid), setup: found.setup, grid: found.grid } : null;
  };
  const end = records.find(r => r.k === "end");
  return { at, call, start, end: end?.k === "end" ? end.at : Infinity };
}

/** Most distinct receivers in any window of the given length. */
export function peakReceivers(spots: { time: number; receiver: string }[], windowMs = PEAK_WINDOW_MS): number {
  const sorted = [...spots].sort((a, b) => a.time - b.time);
  const inWindow = new Map<string, number>();
  let from = 0;
  let peak = 0;
  for (const s of sorted) {
    inWindow.set(s.receiver, (inWindow.get(s.receiver) ?? 0) + 1);
    while (s.time - sorted[from].time > windowMs) {
      const old = sorted[from++].receiver;
      const left = inWindow.get(old)! - 1;
      if (left) inWindow.set(old, left);
      else inWindow.delete(old);
    }
    peak = Math.max(peak, inWindow.size);
  }
  return peak;
}

interface BandData {
  reportsOfMe: number;
  receiversOfMe: Set<string>;
  peak: number;
  /** receiver -> one median difference per session, so a long session counts once. */
  diffs: Map<string, number[]>;
  missed: Set<string>;
}

interface SetupData {
  setup: Setup;
  grid: string;
  sessions: Set<string>;
  transmissions: number;
  bands: Map<string, BandData>;
}

export function summarize(sessions: Session[], radiusKm = DEFAULT_RADIUS_KM): Summary {
  const setups = new Map<string, SetupData>();
  const gatePeaks = RADII_KM.map(() => new Set<string>());

  const setupFor = (at: At, sessionId: string): SetupData => {
    let data = setups.get(at.key);
    if (!data) {
      data = { setup: at.setup, grid: at.grid.slice(0, 4), sessions: new Set(), transmissions: 0, bands: new Map() };
      setups.set(at.key, data);
    }
    data.sessions.add(sessionId);
    return data;
  };
  const bandFor = (data: SetupData, band: string): BandData => {
    let b = data.bands.get(band);
    if (!b) {
      b = { reportsOfMe: 0, receiversOfMe: new Set(), peak: 0, diffs: new Map(), missed: new Set() };
      data.bands.set(band, b);
    }
    return b;
  };

  for (const session of sessions) {
    const line = timeline(session.records);
    if (!line.call) continue;
    const me = baseCall(line.call);
    const origins = new Map<string, LatLon | null>();
    const origin = (grid: string) => {
      if (!origins.has(grid)) origins.set(grid, gridToLatLon(grid));
      return origins.get(grid)!;
    };

    const mine: { spot: PskSpot; at: At }[] = [];
    const others: { spot: PskSpot; at: At; km: number }[] = [];
    for (const r of session.records) {
      if (r.k === "start") setupFor(line.at(r.at)!, session.id);
      if (r.k === "tx") {
        const at = line.at(r.at);
        if (at) {
          const data = setupFor(at, session.id);
          data.transmissions++;
          bandFor(data, r.band);
        }
      }
      if (r.k !== "spot") continue;
      const spot = r.spot;
      const time = spotTime(spot);
      // Late reports of an earlier outing arrive too; they belong to no setup here.
      if (spot.mode !== "FT8" || time < line.start - 60_000 || time > line.end) continue;
      const at = line.at(time)!;
      if (baseCall(spot.senderCall) === me) mine.push({ spot, at });
      else if (baseCall(spot.receiverCall) !== me) {
        const from = origin(at.grid);
        const to = origin(spot.senderGrid);
        if (from && to) others.push({ spot, at, km: distanceKm(from, to) });
      }
    }

    // Gate: per radius, how many receivers nearby stations reach on each band.
    RADII_KM.forEach((radius, i) => {
      const perBand = new Map<string, { time: number; receiver: string }[]>();
      for (const o of others) {
        if (o.km > radius) continue;
        const list = perBand.get(o.spot.band) ?? [];
        list.push({ time: spotTime(o.spot), receiver: o.spot.receiverCall });
        perBand.set(o.spot.band, list);
      }
      for (const [band, list] of perBand) if (peakReceivers(list) >= GATE_RECEIVERS) gatePeaks[i].add(band);
    });

    const near = others.filter(o => o.km <= radiusKm);
    const byReceiver = new Map<string, typeof near>();
    const peaks = new Map<string, { time: number; receiver: string }[]>();
    for (const o of near) {
      const key = `${o.spot.band}|${o.spot.receiverCall}`;
      const list = byReceiver.get(key) ?? [];
      list.push(o);
      byReceiver.set(key, list);
      const peakKey = `${o.at.key}\n${o.spot.band}`;
      const peakList = peaks.get(peakKey) ?? [];
      peakList.push({ time: spotTime(o.spot), receiver: o.spot.receiverCall });
      peaks.set(peakKey, peakList);
    }
    for (const [peakKey, list] of peaks) {
      const [key, band] = peakKey.split("\n");
      const at = near.find(o => o.at.key === key)!.at;
      const b = bandFor(setupFor(at, session.id), band);
      b.peak = Math.max(b.peak, peakReceivers(list));
    }

    const heardMe = new Set<string>();
    const sessionDiffs = new Map<string, number[]>();
    for (const { spot, at } of mine) {
      const b = bandFor(setupFor(at, session.id), spot.band);
      b.reportsOfMe++;
      b.receiversOfMe.add(spot.receiverCall);
      heardMe.add(`${at.key}\n${spot.band}|${spot.receiverCall}`);
      if (spot.snr === null) continue;
      const time = spotTime(spot);
      const reference = median(
        (byReceiver.get(`${spot.band}|${spot.receiverCall}`) ?? [])
          .filter(o => Math.abs(spotTime(o.spot) - time) <= PAIR_WINDOW_MS && o.spot.snr !== null)
          .map(o => o.spot.snr!),
      );
      if (reference === null) continue;
      const key = `${at.key}\n${spot.band}\n${spot.receiverCall}`;
      const list = sessionDiffs.get(key) ?? [];
      list.push(spot.snr - reference);
      sessionDiffs.set(key, list);
    }
    for (const [diffKey, list] of sessionDiffs) {
      const [key, band, receiver] = diffKey.split("\n");
      const b = setups.get(key)!.bands.get(band)!;
      b.diffs.set(receiver, [...(b.diffs.get(receiver) ?? []), median(list)!]);
    }

    // A receiver "missed" this station if it was hearing neighbors during a transmission.
    for (const r of session.records) {
      if (r.k !== "tx") continue;
      const at = line.at(r.at);
      if (!at) continue;
      for (const o of near) {
        const time = spotTime(o.spot);
        if (o.spot.band !== r.band || time < r.at - TX_SLACK_MS || time > r.until + TX_SLACK_MS) continue;
        if (heardMe.has(`${at.key}\n${r.band}|${o.spot.receiverCall}`)) continue;
        bandFor(setupFor(at, session.id), r.band).missed.add(o.spot.receiverCall);
      }
    }
  }

  const results: SetupResult[] = [...setups.values()].map(data => ({
    ...data.setup,
    grid: data.grid,
    sessions: data.sessions.size,
    transmissions: data.transmissions,
    bands: [...data.bands.entries()]
      .sort(([a], [b]) => BANDS.indexOf(a) - BANDS.indexOf(b))
      .map(([band, b]): BandResult => {
        const perReceiver = [...b.diffs.values()].map(v => median(v)!);
        return {
          band,
          reportsOfMe: b.reportsOfMe,
          receiversOfMe: b.receiversOfMe.size,
          nearbyPeak: b.peak,
          compared: perReceiver.length,
          medianDiff: median(perReceiver),
          scatter: spread(perReceiver),
          missed: b.missed.size,
        };
      }),
  }));

  return {
    radiusKm,
    setups: results,
    gate: RADII_KM.map((radius, i) => ({
      radiusKm: radius,
      bands: [...gatePeaks[i]].sort((a, b) => BANDS.indexOf(a) - BANDS.indexOf(b)),
    })),
  };
}
