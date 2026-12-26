// Band picker stage 0: records PSK Reporter reports while you operate, one file
// per session in <dataDir>/bandpicker/. It only listens: it never keys or tunes
// the radio, and nothing runs unless a session was started.
import fs from "fs";
import path from "path";
import type { Socket } from "socket.io";
import type { ServerContext } from "../context.ts";
import { stationTopics, subscribePsk } from "../pskReporter.ts";
import { baseCall, summarize, RADII_KM, DEFAULT_RADIUS_KM } from "./analysis.ts";
import { distanceKm, gridToLatLon } from "./geo.ts";
import {
  ANTENNAS, type Antenna, type BandPickerState, type Recording, type Session, type SessionInfo,
  type SessionRecord, type Setup, type Summary,
} from "./types.ts";

/** Australian senders on FT8 (DXCC 150): the pool nearby stations come from. */
export const VK_FT8_TOPIC = "pskr/filter/v2/+/FT8/+/+/+/+/150/+";
export const MAX_SESSION_MS = 12 * 60 * 60_000;
export const MAX_FILE_BYTES = 50 * 1024 * 1024;
const TICK_MS = 1000;
const BROADCAST_EVERY = 3;
const ID_RE = /^\d{13}$/;
const FT8_DIALS: [string, number][] = [
  ["160m", 1_840_000], ["80m", 3_573_000], ["60m", 5_357_000], ["40m", 7_074_000], ["30m", 10_136_000],
  ["20m", 14_074_000], ["17m", 18_100_000], ["15m", 21_074_000], ["12m", 24_915_000], ["10m", 28_074_000],
];

/** The band, if the dial is on that band's usual FT8 frequency. Voice overs aren't counted as tests. */
export function ft8Band(freqHz: number): string | null {
  return FT8_DIALS.find(([, dial]) => Math.abs(freqHz - dial) <= 1000)?.[0] ?? null;
}

export function sanitizeSetup(input: any): { setup?: Setup; error?: string } {
  const antenna = String(input?.antenna ?? "") as Antenna;
  if (!ANTENNAS.includes(antenna)) return { error: "Pick an antenna" };
  const powerW = Number(input?.powerW);
  if (!Number.isFinite(powerW) || powerW <= 0 || powerW > 1500) return { error: "Enter your power in watts" };
  const hang = String(input?.hang ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 100);
  return { setup: { antenna, hang, powerW: Math.round(powerW * 10) / 10 } };
}

export function readSession(file: string): SessionRecord[] {
  const records: SessionRecord[] = [];
  for (const line of fs.readFileSync(file, "utf-8").split("\n")) {
    try {
      const r = JSON.parse(line);
      if (r && typeof r.k === "string") records.push(r);
    } catch {
      // A line cut off by a crash or power loss: keep the rest.
    }
  }
  return records;
}

interface Active {
  id: string;
  file: string;
  bytes: number;
  info: Recording;
  stopFeed: () => void;
  timer: NodeJS.Timeout;
  keyedSince: number | null;
  keyedBand: string | null;
  ticks: number;
  dirty: boolean;
}

interface StationSource {
  getStation(): { stationCallsign: string; myGrid: string; txPower: string };
  onStationChange(listener: () => void): () => void;
}

export function createBandPicker(
  ctx: ServerContext,
  dataDir: string,
  station: StationSource,
  subscribe: typeof subscribePsk = subscribePsk,
) {
  const dir = path.join(dataDir, "bandpicker");
  let active: Active | null = null;
  let notice = "";
  /** Listing means reading every file, so it's redone only after a change. */
  let sessionCache: SessionInfo[] | null = null;

  const sessionIds = (): string[] => {
    try {
      return fs.readdirSync(dir).filter(f => f.endsWith(".jsonl")).map(f => f.slice(0, -6)).filter(id => ID_RE.test(id)).sort();
    } catch {
      return [];
    }
  };
  const fileFor = (id: string) => path.join(dir, `${id}.jsonl`);
  const load = (id: string): Session => ({ id, records: readSession(fileFor(id)) });

  const sessions = (): SessionInfo[] => {
    sessionCache ??= sessionIds().filter(id => id !== active?.id).reverse().flatMap(id => {
      const { records } = load(id);
      const start = records.find(r => r.k === "start");
      if (start?.k !== "start") return [];
      let endedAt = start.at;
      let reportsOfMe = 0;
      for (const r of records) {
        if (r.k === "spot") {
          endedAt = Math.max(endedAt, r.spot.time);
          if (baseCall(r.spot.senderCall) === baseCall(start.call)) reportsOfMe++;
        } else if (r.k !== "start") endedAt = Math.max(endedAt, r.at);
      }
      return [{ id, startedAt: start.at, endedAt, antenna: start.antenna, grid: start.grid, reportsOfMe }];
    });
    return sessionCache;
  };

  const lastSetup = (): Setup => {
    if (active) return { antenna: active.info.antenna, hang: active.info.hang, powerW: active.info.powerW };
    for (const id of sessionIds().reverse()) {
      const last = load(id).records.filter(r => r.k === "start" || r.k === "setup").pop();
      if (last?.k === "start" || last?.k === "setup") {
        return { antenna: last.antenna, hang: last.hang, powerW: last.powerW };
      }
    }
    return { antenna: "dipole", hang: "", powerW: Number(station.getStation().txPower) || 20 };
  };

  const snapshot = (): BandPickerState => {
    const s = station.getStation();
    return {
      recording: active ? { ...active.info } : null,
      station: { call: s.stationCallsign, grid: s.myGrid },
      lastSetup: lastSetup(),
      sessions: sessions(),
      notice,
    };
  };

  const broadcast = () => {
    const state = snapshot();
    for (const id of ctx.authenticatedSockets.keys()) ctx.io.to(id).emit("bandpicker:state", state);
  };

  const append = (record: SessionRecord): void => {
    const a = active;
    if (!a) return;
    const line = JSON.stringify(record) + "\n";
    try {
      fs.appendFileSync(a.file, line);
    } catch (e: any) {
      stop(`Stopped: couldn't save (${e?.code ?? e?.message})`);
      return;
    }
    a.bytes += Buffer.byteLength(line);
    a.dirty = true;
  };

  const endTransmission = (now: number) => {
    const a = active;
    if (!a || a.keyedSince === null) return;
    const { keyedSince, keyedBand } = a;
    a.keyedSince = a.keyedBand = null;
    if (keyedBand) {
      a.info.transmissions++;
      append({ k: "tx", at: keyedSince, until: now, band: keyedBand });
    }
  };

  /** Watches the polled rig state for FT8 transmissions, so silence can be told from not transmitting. */
  const tick = () => {
    const a = active;
    if (!a) return;
    const now = Date.now();
    const keyed = ctx.isConnected && !!ctx.lastStatus.ptt;
    if (keyed && a.keyedSince === null) {
      a.keyedSince = now;
      a.keyedBand = ft8Band(Number(ctx.lastStatus.frequency));
    } else if (!keyed) endTransmission(now);
    if (now - a.info.startedAt > MAX_SESSION_MS) return stop("Stopped after 12 hours");
    if (a.bytes > MAX_FILE_BYTES) return stop("Stopped: the session file is full");
    if (++a.ticks % BROADCAST_EVERY === 0 && a.dirty) {
      a.dirty = false;
      broadcast();
    }
  };

  function stop(reason = ""): void {
    const a = active;
    if (!a) return;
    active = null;
    clearInterval(a.timer);
    a.stopFeed();
    try {
      fs.appendFileSync(a.file, JSON.stringify({ k: "end", at: Date.now(), reason }) + "\n");
    } catch {
      // Already reported through `reason` when saving is what failed.
    }
    notice = reason;
    sessionCache = null;
    broadcast();
  }

  const start = (data: unknown): { ok: boolean; error?: string } => {
    if (active) return { ok: false, error: "Already recording" };
    const { setup, error } = sanitizeSetup(data);
    if (!setup) return { ok: false, error };
    const s = station.getStation();
    const call = s.stationCallsign.trim().toUpperCase();
    const grid = s.myGrid.trim().toUpperCase();
    const own = stationTopics(call, "");
    if (!own.length) return { ok: false, error: "Set your callsign in the logbook's station settings first" };
    if (!gridToLatLon(grid)) return { ok: false, error: "Set your grid in the logbook's station settings first" };

    const startedAt = Date.now();
    const id = String(startedAt);
    const file = fileFor(id);
    const first: SessionRecord = { k: "start", at: startedAt, call, grid, ...setup };
    try {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(file, JSON.stringify(first) + "\n", { flag: "wx" });
    } catch (e: any) {
      return { ok: false, error: `Couldn't create the session file (${e?.code ?? e?.message})` };
    }
    notice = "";
    sessionCache = null;
    const me = baseCall(call);
    active = {
      id, file, bytes: fs.statSync(file).size, keyedSince: null, keyedBand: null, ticks: 0, dirty: false,
      info: { id, startedAt, call, grid, ...setup, feedUp: false, reportsOfMe: 0, nearbyReports: 0, transmissions: 0 },
      stopFeed: () => {},
      timer: setInterval(tick, TICK_MS),
    };
    active.timer.unref?.();
    const a = active;
    a.stopFeed = subscribe([...own, VK_FT8_TOPIC], {
      onStatus: up => {
        if (active !== a || a.info.feedUp === up) return;
        a.info.feedUp = up;
        append({ k: "feed", at: Date.now(), up });
      },
      onSpot: spot => {
        if (active !== a) return;
        if (baseCall(spot.senderCall) === me) a.info.reportsOfMe++;
        else {
          const from = gridToLatLon(a.info.grid);
          const to = gridToLatLon(spot.senderGrid);
          if (from && to && distanceKm(from, to) <= RADII_KM[RADII_KM.length - 1]) a.info.nearbyReports++;
          // Senders too far away to be neighbors are not worth keeping.
          else if (baseCall(spot.receiverCall) !== me) return;
        }
        append({ k: "spot", spot });
      },
    });
    broadcast();
    return { ok: true };
  };

  const changeSetup = (data: unknown): { ok: boolean; error?: string } => {
    if (!active) return { ok: false, error: "Not recording" };
    const { setup, error } = sanitizeSetup(data);
    if (!setup) return { ok: false, error };
    endTransmission(Date.now());
    if (!active) return { ok: false, error: notice };
    Object.assign(active.info, setup);
    append({ k: "setup", at: Date.now(), ...setup });
    broadcast();
    return { ok: true };
  };

  const remove = (id: unknown): { ok: boolean; error?: string } => {
    if (typeof id !== "string" || !ID_RE.test(id) || id === active?.id) return { ok: false, error: "No such session" };
    try {
      fs.unlinkSync(fileFor(id));
    } catch {
      return { ok: false, error: "No such session" };
    }
    sessionCache = null;
    broadcast();
    return { ok: true };
  };

  const summary = (radiusKm: unknown): Summary =>
    summarize(sessionIds().map(load), RADII_KM.includes(radiusKm as number) ? (radiusKm as number) : DEFAULT_RADIUS_KM);

  const unsubscribeStation = station.onStationChange(() => {
    if (active) {
      const s = station.getStation();
      const grid = s.myGrid.trim().toUpperCase();
      if (s.stationCallsign.trim().toUpperCase() !== active.info.call) return stop("Stopped: your callsign changed");
      if (grid !== active.info.grid && gridToLatLon(grid)) {
        active.info.grid = grid;
        append({ k: "grid", at: Date.now(), grid });
      }
    }
    broadcast();
  });

  const register = (socket: Socket): void => {
    const on = (event: string, handler: (data: any) => object) => {
      socket.on(event, (data: unknown, ack?: (reply: unknown) => void) => {
        let reply: object;
        if (!ctx.authenticatedSockets.has(socket.id)) reply = { ok: false, error: "Not signed in" };
        else {
          try {
            reply = handler(data);
          } catch (e: any) {
            reply = { ok: false, error: e?.message ?? String(e) };
          }
        }
        if (typeof ack === "function") ack(reply);
      });
    };
    on("bandpicker:get", () => ({ ok: true, state: snapshot() }));
    on("bandpicker:start", start);
    on("bandpicker:setup", changeSetup);
    on("bandpicker:stop", () => { stop(); return { ok: true }; });
    on("bandpicker:delete", data => remove(data?.id));
    on("bandpicker:summary", data => ({ ok: true, summary: summary(data?.radiusKm) }));
  };

  return {
    register,
    stop() {
      unsubscribeStation();
      stop();
    },
  };
}
