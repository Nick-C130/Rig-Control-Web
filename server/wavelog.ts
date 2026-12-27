// Client for Wavelog's REST API v2 (https://docs.wavelog.org/developer/api-v2/). The token
// stays on the server; browsers only ever learn whether one is set.

export interface WavelogConfig {
  url: string;
  token: string;
  stationProfileId: number | null;
  /** Grid of the chosen station location; Wavelog rejects a QSO whose MY_GRIDSQUARE differs. */
  stationGrid: string;
  /** Station location picked here that Wavelog has not yet made its active one. */
  activeStationDue: number | null;
  syncQsos: boolean;
  pushRadio: boolean;
  radioName: string;
  /** Last station-location list fetched, kept so locations can be picked with no internet. */
  stations: WavelogStation[];
}

export interface WavelogStation {
  id: number;
  name: string;
  callsign: string;
  gridsquare: string;
  pota: string;
  state: string;
}

export interface WavelogLookup {
  name: string;
  grid: string;
  workedBefore: boolean;
  workedBandMode: boolean;
  dxcc: string;
}

export function defaultWavelogConfig(): WavelogConfig {
  return {
    url: "",
    token: "",
    stationProfileId: null,
    stationGrid: "",
    activeStationDue: null,
    syncQsos: true,
    pushRadio: true,
    radioName: "RigControl Web",
    stations: [],
  };
}

/** Accepts the address as typed or copied from the browser and returns the install's root. */
export function normalizeWavelogUrl(raw: string): string {
  let value = (raw || "").trim();
  if (!value) return "";
  if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
  try {
    const u = new URL(value);
    const path = u.pathname.replace(/\/index\.php(\/.*)?$/i, "").replace(/\/+$/, "");
    return `${u.protocol}//${u.host}${path}`;
  } catch {
    return "";
  }
}

export class WavelogError extends Error {
  /** HTTP status, or 0 when the server couldn't be reached. */
  status: number;
  code: string;
  retryAfterSec: number;
  constructor(message: string, status: number, code = "", retryAfterSec = 0) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

const TIMEOUT_MS = 15_000;

export async function wavelogRequest<T = any>(
  config: Pick<WavelogConfig, "url" | "token">,
  path: string,
  body?: unknown,
  timeoutMs = TIMEOUT_MS,
  method = body === undefined ? "GET" : "POST",
): Promise<T> {
  if (!config.url || !config.token) throw new WavelogError("Wavelog address and API token are not set", 0, "not_configured");
  let res: Response;
  try {
    res = await fetch(`${config.url}/index.php/api/v2/${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${config.token}`,
        Accept: "application/json",
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e: any) {
    const reason = e?.cause?.code || e?.cause?.message || e?.name || "network error";
    throw new WavelogError(`Can't reach Wavelog (${reason})`, 0, "unreachable");
  }
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    // Handled below: a success without JSON is not Wavelog.
  }
  if (!res.ok || !json || !("data" in json)) {
    const code = json?.error?.code ?? "";
    const message = json?.error?.message
      ?? (res.ok ? "The address answered, but not like a Wavelog v2 API" : `Wavelog answered HTTP ${res.status}`);
    throw new WavelogError(message, res.status, code, Number(res.headers.get("retry-after")) || 0);
  }
  return json.data as T;
}

export const REQUIRED_SCOPES = ["qso:write", "station:read", "station:write", "radio:write", "lookup:read"];

export async function testConnection(config: Pick<WavelogConfig, "url" | "token">): Promise<{
  stations: WavelogStation[];
  missingScopes: string[];
}> {
  const who = await wavelogRequest<{ scopes?: string[] }>(config, "token");
  const scopes = who?.scopes ?? [];
  const missingScopes = REQUIRED_SCOPES.filter((s) => !scopes.includes(s));
  let stations: WavelogStation[] = [];
  if (scopes.includes("station:read")) {
    const rows = await wavelogRequest<any[]>(config, "station");
    stations = (Array.isArray(rows) ? rows : []).map((r) => ({
      id: Number(r.id),
      name: String(r.name ?? ""),
      callsign: String(r.callsign ?? ""),
      gridsquare: String(r.gridsquare ?? ""),
      pota: String(r.pota ?? ""),
      state: String(r.state ?? ""),
    }));
  }
  return { stations, missingScopes };
}

/** Makes a station location the one Wavelog itself uses. */
export async function setActiveStation(
  config: Pick<WavelogConfig, "url" | "token">,
  stationProfileId: number,
): Promise<void> {
  await wavelogRequest(config, `station/${stationProfileId}`, { set_active: true }, 8_000, "PATCH");
}

/** Wavelog's own rule for a QSO grid against its station location: one must prefix the other. */
export function gridsConsistent(qsoGrid: string, stationGrid: string): boolean {
  const mine = qsoGrid.trim().toUpperCase();
  if (!mine || !stationGrid.trim()) return false;
  return stationGrid.toUpperCase().split(",").map((g) => g.trim()).some(
    (g) => mine.startsWith(g) || g.startsWith(mine),
  );
}

/** Imports one ADIF record. Wavelog skips duplicates, so retrying after a lost reply is safe. */
export async function uploadQso(
  config: Pick<WavelogConfig, "url" | "token">,
  stationProfileId: number,
  adif: string,
): Promise<{ duplicate: boolean }> {
  const data = await wavelogRequest<{ imported?: number; skipped?: number; messages?: string[] }>(config, "qso", {
    import_type: "adif",
    station_profile_id: stationProfileId,
    adif,
  });
  if ((data.imported ?? 0) > 0) return { duplicate: false };
  if ((data.skipped ?? 0) > 0) return { duplicate: true };
  throw new WavelogError(data.messages?.join(" ") || "Wavelog did not import the QSO", 400, "validation_error");
}

/** Wavelog's radio "mode" is at most 10 characters. */
export function wavelogMode(rigMode: string): string {
  const m = (rigMode || "").toUpperCase();
  return (m === "CWR" ? "CW" : m).slice(0, 10);
}

export async function pushRadioState(
  config: Pick<WavelogConfig, "url" | "token">,
  radio: string,
  frequencyHz: number,
  mode: string,
): Promise<void> {
  await wavelogRequest(config, "radio", { radio, frequency: Math.round(frequencyHz), mode }, 8_000);
}

export async function lookupCall(
  config: Pick<WavelogConfig, "url" | "token">,
  call: string,
  band: string,
  mode: string,
): Promise<WavelogLookup> {
  const query = new URLSearchParams({ callsign: call, detail: "full", callbook: "true" });
  if (band) query.set("band", band);
  if (mode) query.set("mode", mode);
  const d = await wavelogRequest<any>(config, `lookup?${query}`, undefined, 8_000);
  return {
    name: String(d?.name || d?.callbook?.name || ""),
    grid: String(d?.gridsquare || d?.callbook?.gridsquare || ""),
    workedBefore: d?.call_worked === true,
    workedBandMode: d?.call_worked_band_mode === true,
    dxcc: typeof d?.dxcc === "string" ? d.dxcc : "",
  };
}
