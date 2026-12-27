// The local QSO log (works with no internet), its Wavelog sync queue, and the radio-state
// push. The log lives in <dataDir>/logbook.json and the Wavelog settings, including the
// API token, in <dataDir>/wavelog.json.
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import {
  activationCount, adifMode, adifRecord, bandForHz, isParkRef, parseParks, utcDay,
  LOG_MODES, type Qso,
} from "./adif.ts";
import {
  WavelogError, defaultWavelogConfig, gridsConsistent, lookupCall, normalizeWavelogUrl, pushRadioState,
  setActiveStation, testConnection, uploadQso, wavelogMode, type WavelogConfig,
} from "./wavelog.ts";

export type SyncState = "pending" | "synced" | "error";

export interface LoggedQso extends Qso {
  sync: SyncState;
  syncError?: string;
  /** Edited or deleted here after Wavelog got it; Wavelog needs the same change by hand. */
  changedSinceSync?: boolean;
  /** Wavelog station location at the time of logging. */
  stationProfileId?: number | null;
  deleted?: boolean;
  rev: number;
}

export interface StationSettings {
  stationCallsign: string;
  operator: string;
  myPark: string;
  myState: string;
  myGrid: string;
  txPower: string;
  /** The saved or Wavelog location these fields came from; "" once edited by hand. */
  locationKey: string;
}

/** A place you operate from, saved here. Wavelog's own station locations need no saving. */
export interface SavedLocation {
  id: string;
  name: string;
  stationCallsign: string;
  myPark: string;
  myState: string;
  myGrid: string;
  stationProfileId: number | null;
}

export interface LocationChoice {
  key: string;
  label: string;
  source: "saved" | "wavelog";
  stationCallsign: string;
  myPark: string;
  myState: string;
  myGrid: string;
  stationProfileId: number | null;
}

const emptyStation = (): StationSettings => ({
  stationCallsign: "", operator: "", myPark: "", myState: "", myGrid: "", txPower: "", locationKey: "",
});

interface LogFile {
  version: 1;
  station: StationSettings;
  qsos: LoggedQso[];
  locations: SavedLocation[];
}

const CALL_RE = /^(?=.*[A-Z])(?=.*[0-9])[A-Z0-9/]{3,20}$/;

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, max) : "";
}

function parksField(value: unknown): { parks: string; error?: string } {
  const list = parseParks(text(value, 120));
  const bad = list.find((p) => !isParkRef(p));
  return bad ? { parks: "", error: `"${bad}" is not a park reference (for example AU-0001)` } : { parks: list.join(",") };
}

export function sanitizeStation(input: any, current: StationSettings): { station: StationSettings; error?: string } {
  const next = { ...current };
  if (input?.stationCallsign !== undefined) next.stationCallsign = text(input.stationCallsign, 20).toUpperCase();
  if (input?.operator !== undefined) next.operator = text(input.operator, 20).toUpperCase();
  if (input?.myState !== undefined) next.myState = text(input.myState, 10).toUpperCase();
  if (input?.myGrid !== undefined) next.myGrid = text(input.myGrid, 8).toUpperCase();
  if (input?.txPower !== undefined) {
    const power = Number(input.txPower);
    next.txPower = Number.isFinite(power) && power > 0 && power <= 1500 ? String(power) : "";
  }
  if (input?.myPark !== undefined) {
    const { parks, error } = parksField(input.myPark);
    if (error) return { station: current, error };
    next.myPark = parks;
  }
  return { station: next };
}

/** Validates a QSO from the browser. `base` supplies the fields an edit leaves alone. */
export function buildQso(input: any, station: StationSettings, base?: LoggedQso): { qso: Qso; error?: string } {
  const pick = (key: keyof Qso, fallback: string, max: number) =>
    input?.[key] !== undefined ? text(input[key], max) : (base ? String(base[key]) : fallback);

  const call = pick("call", "", 20).toUpperCase();
  const freqHz = Math.round(Number(input?.freqHz !== undefined ? input.freqHz : base?.freqHz ?? 0));
  const logMode = text(input?.logMode, 10).toUpperCase();
  const { mode, submode } = logMode
    ? adifMode(logMode)
    : { mode: base?.mode ?? "", submode: base?.submode ?? "" };
  const time = input?.time !== undefined ? new Date(String(input.time)) : new Date(base?.time ?? Date.now());
  const mine = parksField(pick("myPark", station.myPark, 120));
  const theirs = parksField(pick("theirPark", "", 120));
  const band = Number.isFinite(freqHz) ? bandForHz(freqHz) : "";

  const qso: Qso = {
    id: base?.id ?? crypto.randomUUID(),
    time: Number.isNaN(time.getTime()) ? "" : time.toISOString(),
    call,
    freqHz,
    band,
    mode,
    submode,
    rstSent: pick("rstSent", "", 10),
    rstRcvd: pick("rstRcvd", "", 10),
    name: pick("name", "", 60),
    comment: pick("comment", "", 200),
    grid: pick("grid", "", 8).toUpperCase(),
    myPark: mine.parks,
    theirPark: theirs.parks,
    stationCallsign: base?.stationCallsign ?? station.stationCallsign,
    operator: base?.operator ?? station.operator,
    myState: base?.myState ?? station.myState,
    myGrid: base?.myGrid ?? station.myGrid,
    txPower: base?.txPower ?? station.txPower,
  };

  let error: string | undefined;
  if (!CALL_RE.test(call)) error = "Enter a valid callsign";
  else if (!band) error = "Frequency is outside the amateur bands";
  else if (!logMode && !base) error = "Choose a mode";
  else if (logMode && !(LOG_MODES as readonly string[]).includes(logMode)) error = "Unknown mode";
  else if (!qso.time) error = "Invalid date or time";
  else if (!qso.stationCallsign) error = "Set your station callsign first";
  else error = mine.error ?? theirs.error;
  return { qso, error };
}

export function readJson<T>(file: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch {
    return null;
  }
}

/** Write to a temp file and rename, so a crash or flat battery can't leave half a log. */
export function writeJsonAtomic(file: string, data: unknown, mode?: number): void {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, "w", mode);
  try {
    fs.writeFileSync(fd, JSON.stringify(data, null, 2));
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  if (fs.existsSync(file)) fs.copyFileSync(file, `${file}.bak`);
  fs.renameSync(tmp, file);
}

function loadLog(file: string): LogFile {
  const empty: LogFile = { version: 1, station: emptyStation(), qsos: [], locations: [] };
  if (!fs.existsSync(file) && !fs.existsSync(`${file}.bak`)) return empty;
  let data = readJson<LogFile>(file);
  if (!data || !Array.isArray(data.qsos)) {
    // Keep the unreadable file for recovery; never overwrite a log we couldn't read.
    if (fs.existsSync(file)) {
      const aside = `${file}.corrupt-${Date.now()}`;
      fs.renameSync(file, aside);
      console.error(`[LOG] ${file} was unreadable; moved to ${aside}`);
    }
    data = readJson<LogFile>(`${file}.bak`);
  }
  if (!data || !Array.isArray(data.qsos)) return empty;
  return {
    version: 1,
    station: { ...emptyStation(), ...data.station },
    qsos: data.qsos,
    locations: Array.isArray(data.locations) ? data.locations : [],
  };
}

const TICK_MS = 2_000;
const SYNC_EVERY_MS = 30_000;
// Wavelog drops a radio it hasn't heard from in a while, so an unchanged state is re-sent.
const RADIO_HEARTBEAT_MS = 60_000;
const RADIO_RETRY_MS = 30_000;
const STATIONS_EVERY_MS = 10 * 60_000;
const STATIONS_RETRY_MS = 60_000;
const ACTIVATE_RETRY_MS = 30_000;

export interface Logbook {
  register(socket: Socket): void;
  start(): void;
  stop(): void;
  /** Sends queued QSOs to Wavelog, oldest first. Resolves when the pass ends. */
  syncNow(): Promise<void>;
  /** One pass of the radio-state push; exported for tests. */
  pushRadio(now?: number): Promise<void>;
  /** Makes the picked station location Wavelog's active one, if still due; exported for tests. */
  activateStation(now?: number): Promise<void>;
  addQso(input: unknown): { ok: boolean; error?: string; id?: string };
  /** The current station settings. The grid and park change between activations; don't cache them. */
  getStation(): Readonly<StationSettings>;
  /** Calls `listener` after the station settings change. Returns a function that unsubscribes. */
  onStationChange(listener: (station: Readonly<StationSettings>) => void): () => void;
}

export function createLogbook(ctx: ServerContext, dataDir: string): Logbook {
  const logFile = path.join(dataDir, "logbook.json");
  const configFile = path.join(dataDir, "wavelog.json");
  const log = loadLog(logFile);
  const config: WavelogConfig = { ...defaultWavelogConfig(), ...readJson<Partial<WavelogConfig>>(configFile) };

  const status = { syncError: "", radioError: "", stationError: "" };
  let syncing: Promise<void> | null = null;
  let resync = false;
  let syncNotBefore = 0;
  let lastSyncAttempt = 0;
  let radioBusy = false;
  let radioSent = "";
  let radioSentAt = 0;
  let radioNotBefore = 0;
  let day = utcDay();
  let stationsDueAt = 0;
  let activateBusy = false;
  let activateNotBefore = 0;
  let timer: NodeJS.Timeout | null = null;
  const stationListeners = new Set<(station: Readonly<StationSettings>) => void>();

  const configured = () => !!config.url && !!config.token;

  const locationChoices = (): LocationChoice[] => [
    ...log.locations.map((l) => ({
      key: `saved:${l.id}`,
      label: l.name,
      source: "saved" as const,
      stationCallsign: l.stationCallsign,
      myPark: l.myPark,
      myState: l.myState,
      myGrid: l.myGrid,
      stationProfileId: l.stationProfileId,
    })),
    ...config.stations.map((s) => {
      // A location on a grid boundary lists several squares; a QSO carries one.
      const myGrid = s.gridsquare.split(",")[0].trim().toUpperCase().slice(0, 8);
      return {
        key: `wavelog:${s.id}`,
        label: s.name,
        source: "wavelog" as const,
        stationCallsign: s.callsign.toUpperCase(),
        myPark: parksField(s.pota).parks,
        myState: s.state.toUpperCase().slice(0, 10),
        myGrid,
        stationProfileId: s.id,
      };
    }),
  ];

  const snapshot = () => {
    const qsos = log.qsos.filter((q) => !q.deleted);
    const today = utcDay();
    return {
      qsos,
      station: log.station,
      locations: locationChoices(),
      activation: {
        park: parseParks(log.station.myPark)[0] ?? "",
        utcDay: today,
        count: activationCount(qsos, log.station.myPark, today),
      },
      wavelog: {
        url: config.url,
        hasToken: !!config.token,
        stationProfileId: config.stationProfileId,
        stationGrid: config.stationGrid,
        syncQsos: config.syncQsos,
        pushRadio: config.pushRadio,
        stations: config.stations,
        radioName: config.radioName,
        pending: qsos.filter((q) => q.sync === "pending").length,
        failed: qsos.filter((q) => q.sync === "error").length,
        syncError: status.syncError,
        radioError: status.radioError,
        stationError: status.stationError,
      },
    };
  };

  const broadcast = () => {
    const state = snapshot();
    for (const id of ctx.authenticatedSockets.keys()) ctx.io.to(id).emit("log:state", state);
  };

  const persist = (): string | undefined => {
    try {
      writeJsonAtomic(logFile, log);
      return undefined;
    } catch (e: any) {
      console.error("[LOG] Failed to save the log:", e);
      return `Could not save the log: ${e?.message ?? e}`;
    }
  };

  const setStation = (next: StationSettings): { ok: boolean; error?: string } => {
    const previous = log.station;
    log.station = next;
    const saveError = persist();
    if (saveError) {
      log.station = previous;
      return { ok: false, error: saveError };
    }
    broadcast();
    if (JSON.stringify(previous) !== JSON.stringify(next)) {
      for (const listener of stationListeners) listener({ ...next });
    }
    return { ok: true };
  };

  const persistConfig = (next: WavelogConfig): string | undefined => {
    try {
      writeJsonAtomic(configFile, next, 0o600);
    } catch (e: any) {
      return `Could not save the Wavelog settings: ${e?.message ?? e}`;
    }
    Object.assign(config, next);
    return undefined;
  };

  const activateStation = async (now = Date.now()): Promise<void> => {
    const id = config.activeStationDue;
    if (activateBusy || !id || !configured() || now < activateNotBefore) return;
    activateBusy = true;
    let error = "";
    let done = false;
    try {
      await setActiveStation(config, id);
      done = true;
    } catch (e: any) {
      error = `Wavelog station location not switched: ${e?.message ?? e}`;
      // Wavelog refused this request (no station:write, or no such location); asking again won't help.
      done = [400, 403, 404].includes(e?.status);
      if (!done) activateNotBefore = now + Math.max(ACTIVATE_RETRY_MS, (e?.retryAfterSec ?? 0) * 1000);
    } finally {
      activateBusy = false;
    }
    // Another location may have been picked while this one was being sent.
    if (config.activeStationDue !== id) return activateStation();
    if (done) persistConfig({ ...config, activeStationDue: null });
    if (error !== status.stationError) {
      status.stationError = error;
      broadcast();
    }
  };

  /** A new pick goes to Wavelog at once, whatever happened to the last one. */
  const activateNow = () => {
    activateNotBefore = 0;
    void activateStation();
  };

  /** Fills callsign, park, state and grid from a location, and uploads to its Wavelog station. */
  const selectLocation = (key: unknown): { ok: boolean; error?: string } => {
    const choice = locationChoices().find((c) => c.key === key);
    if (!choice) return { ok: false, error: "That location no longer exists" };
    const profile = config.stations.find((s) => s.id === choice.stationProfileId);
    if (profile) {
      const error = persistConfig({
        ...config,
        stationProfileId: profile.id,
        stationGrid: profile.gridsquare.toUpperCase(),
        activeStationDue: profile.id,
      });
      if (error) return { ok: false, error };
      activateNow();
    }
    return setStation({
      ...log.station,
      stationCallsign: choice.stationCallsign || log.station.stationCallsign,
      myPark: choice.myPark,
      myState: choice.myState,
      myGrid: choice.myGrid,
      locationKey: choice.key,
    });
  };

  /** Saves the current fields under a name, replacing a saved location of the same name. */
  const saveLocation = (name: unknown): { ok: boolean; error?: string } => {
    const label = text(name, 60);
    if (!label) return { ok: false, error: "Give the location a name" };
    const previous = log.locations;
    const existing = previous.find((l) => l.name.toLowerCase() === label.toLowerCase());
    const { stationCallsign, myPark, myState, myGrid } = log.station;
    const saved: SavedLocation = {
      id: existing?.id ?? crypto.randomUUID(),
      name: label,
      stationCallsign,
      myPark,
      myState,
      myGrid,
      stationProfileId: config.stationProfileId,
    };
    log.locations = existing ? previous.map((l) => (l === existing ? saved : l)) : [...previous, saved];
    const result = setStation({ ...log.station, locationKey: `saved:${saved.id}` });
    if (!result.ok) log.locations = previous;
    return result;
  };

  const deleteLocation = (key: unknown): { ok: boolean; error?: string } => {
    const previous = log.locations;
    log.locations = previous.filter((l) => `saved:${l.id}` !== key);
    if (log.locations.length === previous.length) return { ok: false, error: "That location no longer exists" };
    const result = setStation(
      log.station.locationKey === key ? { ...log.station, locationKey: "" } : log.station,
    );
    if (!result.ok) log.locations = previous;
    return result;
  };

  const refreshStations = async (now = Date.now()): Promise<void> => {
    if (!configured()) return;
    stationsDueAt = now + STATIONS_RETRY_MS;
    try {
      const { stations, missingScopes } = await testConnection(config);
      if (missingScopes.includes("station:read")) return;
      stationsDueAt = now + STATIONS_EVERY_MS;
      if (JSON.stringify(stations) === JSON.stringify(config.stations)) return;
      persistConfig({ ...config, stations });
      broadcast();
    } catch {
      // Offline or misconfigured: keep the cached list. Sync and the test button report why.
    }
  };

  const addQso: Logbook["addQso"] = (input) => {
    const { qso, error } = buildQso(input, log.station);
    if (error) return { ok: false, error };
    const logged: LoggedQso = { ...qso, sync: "pending", stationProfileId: config.stationProfileId, rev: 1 };
    log.qsos.push(logged);
    const saveError = persist();
    if (saveError) {
      log.qsos.pop();
      return { ok: false, error: saveError };
    }
    broadcast();
    void syncNow();
    return { ok: true, id: qso.id };
  };

  const updateQso = (input: any): { ok: boolean; error?: string } => {
    const index = log.qsos.findIndex((q) => q.id === input?.id && !q.deleted);
    if (index < 0) return { ok: false, error: "That QSO no longer exists" };
    const old = log.qsos[index];
    const { qso, error } = buildQso(input, log.station, old);
    if (error) return { ok: false, error };
    const sent = old.sync === "synced";
    log.qsos[index] = {
      ...old,
      ...qso,
      sync: sent ? "synced" : "pending",
      syncError: undefined,
      changedSinceSync: sent || old.changedSinceSync,
      rev: old.rev + 1,
    };
    const saveError = persist();
    if (saveError) {
      log.qsos[index] = old;
      return { ok: false, error: saveError };
    }
    broadcast();
    void syncNow();
    return { ok: true };
  };

  // Deleted QSOs stay in the file (flagged), so a mistaken delete can be recovered.
  const deleteQso = (id: unknown): { ok: boolean; error?: string } => {
    const qso = log.qsos.find((q) => q.id === id && !q.deleted);
    if (!qso) return { ok: false, error: "That QSO no longer exists" };
    qso.deleted = true;
    qso.rev += 1;
    const saveError = persist();
    if (saveError) {
      qso.deleted = false;
      return { ok: false, error: saveError };
    }
    broadcast();
    return { ok: true };
  };

  const runSync = async (): Promise<void> => {
    const queue = log.qsos.filter((q) => !q.deleted && q.sync === "pending");
    let changed = false;
    for (const queued of queue) {
      // Re-read: it may have been edited or deleted while earlier ones were sending.
      const qso = log.qsos.find((q) => q.id === queued.id);
      if (!qso || qso.deleted || qso.sync !== "pending") continue;
      const stationProfileId = qso.stationProfileId ?? config.stationProfileId;
      if (!stationProfileId) {
        status.syncError = "Choose a Wavelog station location";
        changed = true;
        break;
      }
      const rev = qso.rev;
      // Judge the grid against the station this QSO goes to, which may not be the current one.
      const stationGrid = config.stations.find((s) => s.id === stationProfileId)?.gridsquare
        ?? (stationProfileId === config.stationProfileId ? config.stationGrid : "");
      const gridMatches = gridsConsistent(qso.myGrid, stationGrid);
      const adif = adifRecord(gridMatches ? qso : { ...qso, myGrid: "" });
      let result: { state: SyncState; error?: string };
      try {
        await uploadQso(config, stationProfileId, adif);
        result = { state: "synced" };
        status.syncError = "";
      } catch (e: any) {
        const err = e instanceof WavelogError ? e : new WavelogError(String(e?.message ?? e), 0);
        // 400 and "forbidden" are about this QSO; anything else (offline, bad token,
        // server trouble, rate limit) is about the connection, so stop and retry later.
        if (err.status === 400 || err.code === "forbidden") {
          result = { state: "error", error: err.message };
        } else {
          status.syncError = err.message;
          if (err.status === 429) syncNotBefore = Date.now() + Math.max(1, err.retryAfterSec) * 1000;
          changed = true;
          break;
        }
      }
      const current = log.qsos.find((q) => q.id === queued.id);
      if (!current) continue;
      current.sync = result.state;
      current.syncError = result.error;
      if (result.state === "synced" && current.rev !== rev) current.changedSinceSync = true;
      persist();
      broadcast();
    }
    if (changed) broadcast();
  };

  const syncNow = (): Promise<void> => {
    if (syncing) {
      resync = true;
      return syncing;
    }
    if (!configured() || !config.syncQsos || Date.now() < syncNotBefore) return Promise.resolve();
    lastSyncAttempt = Date.now();
    syncing = runSync()
      .catch((e) => console.error("[LOG] Wavelog sync failed:", e))
      .finally(() => {
        syncing = null;
        // Something was logged during the pass; go again unless Wavelog is unreachable.
        const again = resync && !status.syncError;
        resync = false;
        if (again) void syncNow();
      });
    return syncing;
  };

  const pushRadio = async (now = Date.now()): Promise<void> => {
    if (radioBusy || !configured() || !config.pushRadio || now < radioNotBefore) return;
    const s = ctx.lastStatus;
    const frequency = Number(s.frequency);
    // Without a poll timestamp, lastStatus still holds the built-in placeholder values.
    if (!ctx.isConnected || ctx.powerState === "off" || !s.timestamp || !(frequency > 0)) return;
    const mode = wavelogMode(s.mode);
    const key = `${frequency}|${mode}|${config.radioName}`;
    if (key === radioSent && now - radioSentAt < RADIO_HEARTBEAT_MS) return;
    radioBusy = true;
    let error = "";
    try {
      await pushRadioState(config, config.radioName, frequency, mode);
      radioSent = key;
      radioSentAt = now;
    } catch (e: any) {
      error = e?.message ?? String(e);
      radioNotBefore = now + Math.max(RADIO_RETRY_MS, (e?.retryAfterSec ?? 0) * 1000);
    } finally {
      radioBusy = false;
    }
    if (error !== status.radioError) {
      status.radioError = error;
      broadcast();
    }
  };

  const tick = () => {
    const now = Date.now();
    if (utcDay(now) !== day) {
      day = utcDay(now);
      broadcast(); // the activation count restarts at 00:00 UTC
    }
    void pushRadio(now);
    void activateStation(now);
    if (now >= stationsDueAt) void refreshStations(now);
    if (now - lastSyncAttempt >= SYNC_EVERY_MS && log.qsos.some((q) => !q.deleted && q.sync === "pending")) {
      void syncNow();
    }
  };

  const saveConfig = (input: any): { ok: boolean; error?: string } => {
    const next: WavelogConfig = { ...config };
    if (input?.url !== undefined) {
      next.url = normalizeWavelogUrl(text(input.url, 300));
      if (!next.url && text(input.url, 300)) return { ok: false, error: "That Wavelog address is not a valid URL" };
    }
    const token = text(input?.token, 200);
    if (token) next.token = token;
    // Never send a saved token to a different server.
    else if (input?.clearToken || (config.url && new URL(config.url).host !== (next.url && new URL(next.url).host))) next.token = "";
    // Station ids mean nothing on another server.
    if (next.url !== config.url) Object.assign(next, { stations: [], stationProfileId: null, stationGrid: "", activeStationDue: null });
    if (input?.stationProfileId !== undefined) {
      const id = Number(input.stationProfileId);
      next.stationProfileId = Number.isInteger(id) && id > 0 ? id : null;
      next.activeStationDue = next.stationProfileId;
    }
    if (input?.stationGrid !== undefined) next.stationGrid = text(input.stationGrid, 8).toUpperCase();
    if (input?.syncQsos !== undefined) next.syncQsos = input.syncQsos === true;
    if (input?.pushRadio !== undefined) next.pushRadio = input.pushRadio === true;
    if (input?.radioName !== undefined) next.radioName = text(input.radioName, 100) || "RigControl Web";
    const saveError = persistConfig(next);
    if (saveError) return { ok: false, error: saveError };
    status.syncError = "";
    status.radioError = "";
    status.stationError = "";
    radioSent = "";
    radioNotBefore = 0;
    syncNotBefore = 0;
    broadcast();
    void refreshStations();
    void syncNow();
    activateNow();
    return { ok: true };
  };

  const register = (socket: Socket) => {
    // Handlers outlive a logout on the same socket, so every event re-checks the session.
    const on = (event: string, handler: (data: any) => unknown, adminOnly = false) => {
      socket.on(event, async (data: any, ack?: (reply: unknown) => void) => {
        const reply = typeof data === "function" ? data : ack;
        const session = ctx.authenticatedSockets.get(socket.id);
        let result: unknown;
        if (!session) result = { ok: false, error: "Not signed in" };
        else if (adminOnly && session.role !== "admin") result = { ok: false, error: "Only an admin can change Wavelog settings" };
        else {
          try {
            result = await handler(typeof data === "function" ? undefined : data);
          } catch (e: any) {
            result = { ok: false, error: e?.message ?? String(e) };
          }
        }
        if (typeof reply === "function") reply(result);
      });
    };

    socket.on("log:get", (_data: unknown, ack?: (reply: unknown) => void) => {
      const session = ctx.authenticatedSockets.get(socket.id);
      ack?.(session
        ? { ok: true, canConfigure: session.role === "admin", ...snapshot() }
        : { ok: false, error: "Not signed in" });
    });
    on("log:add", addQso);
    on("log:update", updateQso);
    on("log:delete", (data) => deleteQso(data?.id));
    on("log:set-station", (data) => {
      const { station, error } = sanitizeStation(data, log.station);
      if (error) return { ok: false, error };
      // Changing where or who by hand means it is no longer the selected location.
      const moved = (["stationCallsign", "myPark", "myState", "myGrid"] as const)
        .some((k) => station[k] !== log.station[k]);
      return setStation(moved ? { ...station, locationKey: "" } : station);
    });
    on("log:select-location", (data) => selectLocation(data?.key));
    on("log:save-location", (data) => saveLocation(data?.name));
    on("log:delete-location", (data) => deleteLocation(data?.key));
    on("log:sync-now", async (data) => {
      if (data?.retryFailed) {
        for (const q of log.qsos) {
          if (q.sync === "error" && !q.deleted) {
            q.sync = "pending";
            q.syncError = undefined;
            q.stationProfileId = config.stationProfileId;
          }
        }
        persist();
        broadcast();
      }
      syncNotBefore = 0;
      await syncNow();
      return { ok: !status.syncError, error: status.syncError || undefined };
    });
    on("wavelog:set-config", saveConfig, true);
    on("wavelog:test", async () => {
      const result = await testConnection(config);
      if (!result.missingScopes.includes("station:read")) {
        persistConfig({ ...config, stations: result.stations });
        broadcast();
      }
      return { ok: true, ...result };
    }, true);
    on("wavelog:lookup", async (data) => {
      const call = text(data?.call, 20).toUpperCase();
      if (!configured() || !CALL_RE.test(call)) return { ok: false };
      const logMode = text(data?.logMode, 10).toUpperCase();
      const result = await lookupCall(config, call, text(data?.band, 6), logMode ? adifMode(logMode).mode : "");
      return { ok: true, ...result };
    });
  };

  return {
    register,
    addQso,
    syncNow,
    pushRadio,
    activateStation,
    getStation: () => ({ ...log.station }),
    onStationChange(listener) {
      stationListeners.add(listener);
      return () => stationListeners.delete(listener);
    },
    start() {
      if (timer) return;
      timer = setInterval(tick, TICK_MS);
      timer.unref?.();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}
