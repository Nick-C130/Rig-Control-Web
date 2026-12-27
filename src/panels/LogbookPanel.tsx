import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Socket } from "socket.io-client";
import { BookOpen, Pencil, Settings, Trash2, Upload, X } from "lucide-react";
import { cn } from "../utils";
import type { RigStatus } from "../types";
import PanelChrome from "../components/PanelChrome";
import ContactMap from "../components/ContactMap";
import ParkMap from "../components/ParkMap";
import ParksDialog from "../components/ParksDialog";
import { useParkSuggestions, type Park } from "../hooks/useParks";
import { useParkLocation } from "../hooks/useParkLocation";
import { placeContact } from "../utils/contactMap";
import { gridToLatLon } from "../utils/propagation";
import { useLogbook, type LogState, type LoggedQso, type LogReply } from "../hooks/useLogbook";
import {
  LOG_MODES, adifMode, bandForHz, defaultRst, dupeKey, logModeFromRig, logModeOf,
  parseParks, potaFiles, utcDay, type PotaFile,
} from "../../server/adif";
import VoiceFill, { type Suggestion } from "../components/VoiceFill";
import SpotDxForm from "../components/SpotDxForm";

export const POTA_UPLOAD_URL = "https://pota.app/#/user/logs";

const input =
  "w-full min-w-0 px-2 py-1 rounded bg-app border border-line text-ink text-xs font-mono focus:outline-none focus:border-emerald-500";
const button =
  "px-2 py-1 rounded border border-line text-[0.625rem] font-bold uppercase tracking-wide text-muted hover:text-ink hover:border-line-strong disabled:opacity-40";

type Request = (event: string, data?: unknown, timeoutMs?: number) => Promise<LogReply>;

function Field({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <label className={cn("flex flex-col gap-0.5 min-w-0", className)}>
      <span className="text-[0.5625rem] uppercase tracking-wider font-bold text-muted">{label}</span>
      {children}
    </label>
  );
}

/** The name of the park entered, or while a name is typed, the parks it could be. */
function ParkHint({ value, grid, request, onPick }: {
  value: string;
  grid: string;
  request: Request;
  onPick: (park: Park) => void;
}) {
  const { park, matches } = useParkSuggestions(value, grid, request);
  if (park) return <span className="text-[0.625rem] text-muted truncate" data-testid="park-name">{park.name}</span>;
  if (!matches.length) return null;
  return (
    <ul className="max-h-32 overflow-y-auto custom-scrollbar rounded border border-line" data-testid="park-matches">
      {matches.map((p) => (
        <li key={p.ref}>
          {/* Keeps the field focused, so its half-typed name is not saved first. */}
          <button type="button" className="w-full text-left px-1.5 py-0.5 text-[0.6875rem] hover:bg-ink/5"
            onMouseDown={(e) => e.preventDefault()} onClick={() => onPick(p)}>
            <span className="font-mono font-bold">{p.ref}</span> {p.name}
          </button>
        </li>
      ))}
    </ul>
  );
}

function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-label={title}
        className="w-full max-w-md max-h-[85vh] overflow-y-auto p-4 rounded-2xl bg-panel border border-line shadow-2xl text-xs text-ink space-y-3"
      >
        <div className="flex items-center justify-between">
          <span className="font-bold uppercase text-muted">{title}</span>
          <button type="button" onClick={onClose} aria-label="Close" className="p-1 rounded text-muted hover:text-ink">
            <X size={14} />
          </button>
        </div>
        {children}
      </div>
    </div>,
    document.body,
  );
}

function SetupDialog({ state, canConfigure, request, onClose }: {
  state: LogState;
  canConfigure: boolean;
  request: Request;
  onClose: () => void;
}) {
  const [station, setStation] = useState(state.station);
  const [url, setUrl] = useState(state.wavelog.url);
  const [token, setToken] = useState("");
  const [radioName, setRadioName] = useState(state.wavelog.radioName);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const w = state.wavelog;
  const stations = w.stations;

  const saveStation = async () => {
    const { myPark: _park, myGrid: _grid, ...fields } = station;
    const reply = await request("log:set-station", fields);
    setMessage(reply.ok ? "Station saved" : reply.error ?? "Could not save");
  };

  const test = async () => {
    const reply = await request("wavelog:test");
    if (!reply.ok) return setMessage(reply.error ?? "Test failed");
    setMessage(
      reply.missingScopes?.length
        ? `Connected, but the token is missing: ${reply.missingScopes.join(", ")}`
        : "Connected. Choose your station location below.",
    );
  };

  const connect = async () => {
    setBusy(true);
    setMessage("Connecting…");
    const reply = await request("wavelog:set-config", { url, token, radioName });
    if (reply.ok) {
      setToken("");
      await test();
    } else {
      setMessage(reply.error ?? "Could not save");
    }
    setBusy(false);
  };

  const setOption = async (patch: object) => {
    const reply = await request("wavelog:set-config", patch);
    if (!reply.ok) setMessage(reply.error ?? "Could not save");
  };

  const stationInput = (key: keyof typeof station, label: string, placeholder: string) => (
    <Field label={label}>
      <input
        className={input}
        value={station[key]}
        placeholder={placeholder}
        data-testid={`log-setup-${key}`}
        onChange={(e) => setStation({ ...station, [key]: e.target.value })}
      />
    </Field>
  );

  return (
    <Dialog title="Logbook setup" onClose={onClose}>
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void saveStation();
        }}
      >
        <div className="grid grid-cols-2 gap-2">
          {stationInput("stationCallsign", "Station callsign", "VK2ABC/P")}
          {stationInput("operator", "Operator (if different)", "")}
          {stationInput("myState", "State", "NSW")}
          {stationInput("txPower", "TX power (W)", "10")}
        </div>
        <button type="submit" className={button} data-testid="log-setup-save">Save station</button>
      </form>

      <div className="border-t border-line pt-3 space-y-2">
        <div className="font-bold uppercase text-muted">Wavelog</div>
        {!canConfigure ? (
          <p className="text-faint">Only an admin can change the Wavelog connection.</p>
        ) : (
          <>
            <Field label="Address">
              <input className={input} value={url} placeholder="https://log.example.com" onChange={(e) => setUrl(e.target.value)} />
            </Field>
            <Field label={w.hasToken ? "API token (saved; type to replace)" : "API v2 token"}>
              <input
                className={input}
                type="password"
                autoComplete="off"
                value={token}
                placeholder={w.hasToken ? "••••••••" : "wl2_…"}
                onChange={(e) => setToken(e.target.value)}
              />
            </Field>
            <Field label="Radio name shown in Wavelog">
              <input className={input} value={radioName} onChange={(e) => setRadioName(e.target.value)} />
            </Field>
            <p className="text-faint leading-snug">
              The token needs these scopes: qso:write, station:read, station:write, radio:write and lookup:read. It is stored by the app
              on this computer.
            </p>
            <button type="button" className={button} disabled={busy} onClick={() => void connect()}>
              Save and test
            </button>
            {stations.length > 0 && (
              <Field label="Station location">
                <select
                  className={input}
                  value={w.stationProfileId ?? ""}
                  onChange={(e) => {
                    const chosen = stations.find((s) => s.id === Number(e.target.value));
                    void setOption({ stationProfileId: chosen?.id ?? null, stationGrid: chosen?.gridsquare ?? "" });
                  }}
                >
                  <option value="">Choose…</option>
                  {stations.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.callsign}{s.pota ? `, ${s.pota}` : ""})
                    </option>
                  ))}
                </select>
              </Field>
            )}
            <label className="flex items-center justify-between gap-2">
              <span>Upload QSOs</span>
              <input type="checkbox" className="accent-emerald-500" checked={w.syncQsos} onChange={(e) => void setOption({ syncQsos: e.target.checked })} />
            </label>
            <label className="flex items-center justify-between gap-2">
              <span>Send radio frequency and mode</span>
              <input type="checkbox" className="accent-emerald-500" checked={w.pushRadio} onChange={(e) => void setOption({ pushRadio: e.target.checked })} />
            </label>
          </>
        )}
      </div>
      {message && <p role="status" className="text-emerald-500">{message}</p>}
    </Dialog>
  );
}

async function saveAdif(file: PotaFile): Promise<boolean> {
  if (window.electron?.saveTextFile) {
    const result = await window.electron.saveTextFile(file.content, file.filename);
    return result.ok;
  }
  const url = URL.createObjectURL(new Blob([file.content], { type: "text/plain" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = file.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return true;
}

function PotaDialog({ qsos, onClose }: { qsos: LoggedQso[]; onClose: () => void }) {
  const files = potaFiles(qsos);

  const exportAndOpen = async (file: PotaFile) => {
    // In a browser the download starts synchronously, so the new tab still counts as a click.
    const saved = saveAdif(file);
    if (!window.electron?.saveTextFile) window.open(POTA_UPLOAD_URL, "_blank", "noopener");
    else if (await saved) window.open(POTA_UPLOAD_URL, "_blank", "noopener");
  };

  return (
    <Dialog title="Upload to POTA" onClose={onClose}>
      <p className="text-faint leading-snug">
        One file per park per UTC day. Save it, then drag it onto pota.app's upload page.
      </p>
      {files.length === 0 && <p>No QSOs with a park yet.</p>}
      <ul className="space-y-2">
        {files.map((file) => (
          <li key={file.filename} className="flex items-center justify-between gap-2" data-testid="pota-file">
            <div className="min-w-0">
              <div className="font-mono font-bold">{file.park} · {file.day}</div>
              <div className={cn(file.qsoCount < 10 ? "text-amber-500" : "text-muted")}>
                {file.qsoCount} QSO{file.qsoCount === 1 ? "" : "s"}
                {file.qsoCount < 10 && " (10 needed to activate)"}
              </div>
            </div>
            <button type="button" className={button} onClick={() => void exportAndOpen(file)}>
              Export and open pota.app
            </button>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

interface Draft {
  call: string;
  theirPark: string;
  comment: string;
  /** null means "fill in automatically". */
  rstSent: string | null;
  rstRcvd: string | null;
  name: string | null;
  grid: string | null;
  freqMhz: string | null;
  logMode: string | null;
  time: string | null;
}

const emptyDraft: Draft = {
  call: "", theirPark: "", comment: "", rstSent: null, rstRcvd: null, name: null, grid: null, freqMhz: null, logMode: null, time: null,
};

export default function LogbookPanel({ socket, status, connected }: {
  socket: Socket | null;
  status: RigStatus;
  connected: boolean;
}) {
  const { state, canConfigure, request } = useLogbook(socket);
  const [isCollapsed, setIsCollapsed] = useState(false);
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editing, setEditing] = useState<string | null>(null);
  const [parkDraft, setParkDraft] = useState<string | null>(null);
  const [gridDraft, setGridDraft] = useState<string | null>(null);
  /** Non-null while naming a location to save. */
  const [locationName, setLocationName] = useState<string | null>(null);
  const [confirmForget, setConfirmForget] = useState(false);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"setup" | "pota" | "parks" | "spot-dx" | null>(null);
  const [lookup, setLookup] = useState<{ call: string; name: string; grid: string; workedBefore: boolean; dxcc: string } | null>(null);
  const [spotNote, setSpotNote] = useState("");
  const [entry, setEntry] = useState(0);
  const [inCallBox, setInCallBox] = useState(false);
  const callRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);

  const radioLive = connected && status.powerState !== "off";
  const rigHz = radioLive ? Number(status.frequency) || 0 : 0;
  const rigMode = radioLive ? logModeFromRig(status.mode) : "USB";

  // A typed frequency or mode holds until the radio itself changes.
  useEffect(() => {
    if (editing) return;
    setDraft((d) => ({ ...d, freqMhz: null }));
  }, [rigHz, editing]);
  useEffect(() => {
    if (editing) return;
    setDraft((d) => ({ ...d, logMode: null }));
  }, [rigMode, editing]);

  const freqText = draft.freqMhz ?? (rigHz ? (rigHz / 1e6).toFixed(4) : "");
  const freqHz = draft.freqMhz === null ? rigHz : Math.round(parseFloat(draft.freqMhz) * 1e6) || 0;
  const band = bandForHz(freqHz);
  const logMode = draft.logMode ?? rigMode;
  const call = draft.call.trim().toUpperCase();
  const found = lookup && lookup.call === call ? lookup : null;
  const name = draft.name ?? found?.name ?? "";
  // Their park says where they are better than the callbook's home address does.
  const parkGrid = useParkLocation(parseParks(draft.theirPark)[0] ?? "", request);
  const grid = draft.grid ?? (parkGrid || found?.grid || "");

  const hasToken = !!state?.wavelog.hasToken;
  useEffect(() => {
    if (!hasToken || call.length < 3) return;
    let stale = false;
    const timer = setTimeout(() => {
      void request("wavelog:lookup", { call, band, logMode }).then((r) => {
        if (!stale && r.ok) {
          setLookup({ call, name: r.name, grid: r.grid, workedBefore: r.workedBefore, dxcc: r.dxcc });
        }
      });
    }, 600);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [call, band, logMode, hasToken, request]);

  const qsos = state?.qsos ?? [];
  const myPark = state?.station.myPark ?? "";
  const previous = call ? qsos.filter((q) => q.call === call && q.id !== editing) : [];
  const { mode, submode } = adifMode(logMode);
  const candidate = dupeKey({
    call, band, mode, submode, time: draft.time ?? new Date().toISOString(), myPark, theirPark: draft.theirPark,
  });
  const isDupe = !editing && previous.some((q) => dupeKey(q) === candidate);

  // Stable, so a recording that stops itself still reaches this.
  const suggest = useCallback(({ call: heardCall, rst }: Suggestion) => {
    setDraft((d) => ({ ...d, ...(heardCall ? { call: heardCall } : {}), ...(rst ? { rstSent: rst } : {}) }));
    setError("");
  }, []);

  const reset = () => {
    setEntry((n) => n + 1);
    setDraft(emptyDraft);
    setEditing(null);
    setError("");
  };

  const commitPark = async () => {
    if (parkDraft === null) return;
    const reply = await request("log:set-station", { myPark: parkDraft });
    if (reply.ok) {
      setParkDraft(null);
      setError("");
    } else {
      setError(reply.error ?? "Could not save the park");
    }
  };

  const commitGrid = async () => {
    if (gridDraft === null) return;
    const reply = await request("log:set-station", { myGrid: gridDraft });
    if (reply.ok) setGridDraft(null);
    else setError(reply.error ?? "Could not save the grid");
  };

  const selectLocation = async (key: string) => {
    if (!key) return;
    setParkDraft(null);
    setGridDraft(null);
    setConfirmForget(false);
    const reply = await request("log:select-location", { key });
    setError(reply.ok ? "" : reply.error ?? "Could not select that location");
  };

  const saveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    const reply = await request("log:save-location", { name: locationName });
    if (reply.ok) {
      setLocationName(null);
      setError("");
    } else {
      setError(reply.error ?? "Could not save the location");
    }
  };

  const forgetLocation = async (key: string) => {
    setConfirmForget(false);
    const reply = await request("log:delete-location", { key });
    if (!reply.ok) setError(reply.error ?? "Could not remove the location");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingRef.current) return; // a double Enter must not log twice
    if (!call) return;
    savingRef.current = true;
    setSaving(true);
    const data = {
      call,
      freqHz,
      logMode,
      rstSent: draft.rstSent ?? defaultRst(logMode),
      rstRcvd: draft.rstRcvd ?? defaultRst(logMode),
      theirPark: draft.theirPark,
      name,
      comment: draft.comment,
      grid,
      ...(draft.time ? { time: draft.time } : {}),
    };
    const reply = editing
      ? await request("log:update", { id: editing, ...data })
      : await request("log:add", data);
    savingRef.current = false;
    setSaving(false);
    if (!reply.ok) return setError(reply.error ?? "Could not save the QSO");
    reset();
    callRef.current?.focus();
  };

  const edit = (q: LoggedQso) => {
    setEntry((n) => n + 1);
    setEditing(q.id);
    setError("");
    setDraft({
      call: q.call,
      theirPark: q.theirPark,
      comment: q.comment,
      rstSent: q.rstSent,
      rstRcvd: q.rstRcvd,
      name: q.name,
      grid: q.grid,
      freqMhz: (q.freqHz / 1e6).toFixed(6),
      logMode: logModeOf(q),
      time: q.time,
    });
  };

  const remove = async (id: string) => {
    setConfirmDelete(null);
    const reply = await request("log:delete", { id });
    if (!reply.ok) setError(reply.error ?? "Could not delete");
    else if (editing === id) reset();
  };

  const spotMe = async () => {
    const text = [freqHz ? `${(freqHz / 1000).toFixed(1)} kHz` : "", logMode, parseParks(myPark)[0] ?? ""]
      .filter(Boolean)
      .join(" ");
    window.open("https://pota.app/", "_blank", "noopener");
    try {
      await navigator.clipboard.writeText(text);
      setSpotNote(`Copied: ${text}`);
    } catch {
      setSpotNote(`Spot: ${text}`);
    }
  };

  // The current activation, or everything logged today when not activating.
  const park = parseParks(myPark)[0] ?? "";
  const utcToday = utcDay();
  const myGrid = state?.station.myGrid ?? "";
  const home = useMemo(() => gridToLatLon(myGrid), [myGrid]);
  const allQsos = state?.qsos;
  const mapped = useMemo(() => {
    const session = (allQsos ?? []).filter(
      (q) => utcDay(q.time) === utcToday && (!park || parseParks(q.myPark).includes(park)) && q.id !== editing,
    );
    const placed = session.map((q) => {
      const at = placeContact(q.call, q.grid);
      return at && { ...at, rstSent: q.rstSent, rstRcvd: q.rstRcvd };
    });
    return {
      contacts: placed.filter((c) => c !== null),
      missing: placed.filter((c) => c === null).length,
    };
  }, [allQsos, park, utcToday, editing]);
  const entering = call.length >= 3 || (!!call && !!grid);
  const focusSent = draft.rstSent ?? defaultRst(logMode);
  const focusRcvd = draft.rstRcvd ?? defaultRst(logMode);
  const focus = useMemo(() => {
    const at = entering ? placeContact(call, grid) : null;
    return at && { ...at, rstSent: focusSent, rstRcvd: focusRcvd };
  }, [entering, call, grid, focusSent, focusRcvd]);
  const [showMap, setShowMap] = useState(() => localStorage.getItem("log-map") !== "off");
  const [mapView, setMapView] = useState<"contacts" | "parks">("contacts");
  const toggleMap = () => {
    localStorage.setItem("log-map", showMap ? "off" : "on");
    setShowMap(!showMap);
  };

  const w = state?.wavelog;
  const count = state?.activation.count ?? 0;
  const syncLabel = !w?.hasToken
    ? "Local only"
    : w.failed
      ? `${w.failed} failed`
      : w.pending
        ? `${w.pending} to sync`
        : "Synced";
  const today = utcDay();
  const recent = [...qsos].sort((a, b) => b.time.localeCompare(a.time)).slice(0, 15);

  return (
    <PanelChrome
      title="Logbook"
      icon={<BookOpen size={12} />}
      isCollapsed={isCollapsed}
      setIsCollapsed={setIsCollapsed}
      headerActions={
        <>
          {parseParks(myPark).length > 0 && (
            <span
              data-testid="log-count"
              title="QSOs for this park this UTC day"
              className={cn("font-mono font-bold text-[0.625rem]", count >= 10 ? "text-emerald-500" : "text-amber-500")}
            >
              {count}/10
            </span>
          )}
          <button
            type="button"
            onClick={() => setDialog("setup")}
            title="Logbook and Wavelog setup"
            aria-label="Logbook setup"
            className="p-1 rounded text-muted hover:text-ink hover:bg-ink/5"
          >
            <Settings size={13} />
          </button>
        </>
      }
      className="shadow-lg"
      bodyClassName="p-3 space-y-2"
      headerSize="sm"
    >
      {!state ? (
        <p className="text-xs text-faint">Loading the log…</p>
      ) : (
        <>
          {!state.station.stationCallsign && (
            <button type="button" className={cn(button, "w-full text-amber-500")} onClick={() => setDialog("setup")}>
              Set your station callsign to start logging
            </button>
          )}
          {locationName === null ? (
            <div className="flex items-end gap-2">
              <Field
                label={`Location${state.station.stationCallsign ? ` · ${state.station.stationCallsign}` : ""}`}
                className="flex-1"
              >
                <select
                  className={input}
                  data-testid="log-location"
                  value={state.locations.some((l) => l.key === state.station.locationKey) ? state.station.locationKey : ""}
                  onChange={(e) => void selectLocation(e.target.value)}
                >
                  <option value="">{state.locations.length ? "Choose a location…" : "No saved locations yet"}</option>
                  {(["saved", "wavelog"] as const).map((source) => {
                    const list = state.locations.filter((l) => l.source === source);
                    return list.length > 0 && (
                      <optgroup key={source} label={source === "saved" ? "Saved here" : "Wavelog"}>
                        {list.map((l) => (
                          <option key={l.key} value={l.key}>
                            {[l.label, l.stationCallsign, l.myPark, l.myGrid].filter(Boolean).join(" · ")}
                          </option>
                        ))}
                      </optgroup>
                    );
                  })}
                </select>
              </Field>
              {state.station.locationKey.startsWith("saved:") ? (
                <button
                  type="button"
                  className={cn(button, confirmForget && "text-red-500")}
                  data-testid="log-location-forget"
                  onBlur={() => setConfirmForget(false)}
                  onClick={() => (confirmForget ? void forgetLocation(state.station.locationKey) : setConfirmForget(true))}
                >
                  {confirmForget ? "Remove?" : "Remove"}
                </button>
              ) : (
                <button type="button" className={button} data-testid="log-location-new" aria-label="Save as new location" onClick={() => setLocationName("")}>
                  Save
                </button>
              )}
            </div>
          ) : (
            <form onSubmit={saveLocation} className="flex items-end gap-2">
              <Field label="Name this location" className="flex-1">
                <input
                  autoFocus
                  className={input}
                  data-testid="log-location-name"
                  value={locationName}
                  placeholder="Home, or the park's name"
                  onChange={(e) => setLocationName(e.target.value)}
                />
              </Field>
              <button type="submit" className={button} data-testid="log-location-save" aria-label="Save location">Save</button>
              <button type="button" className={button} onClick={() => setLocationName(null)}>Cancel</button>
            </form>
          )}

          <div className="grid grid-cols-3 gap-2">
            <Field label="My park (blank when not activating)" className="col-span-2">
              <input
                className={cn(input, "uppercase")}
                data-testid="log-my-park"
                value={parkDraft ?? myPark}
                placeholder="AU-0001"
                onChange={(e) => setParkDraft(e.target.value)}
                onBlur={() => void commitPark()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </Field>
            <Field label="My grid">
              <input
                className={cn(input, "uppercase")}
                data-testid="log-my-grid"
                value={gridDraft ?? state.station.myGrid}
                placeholder="QF56"
                maxLength={8}
                onChange={(e) => setGridDraft(e.target.value)}
                onBlur={() => void commitGrid()}
                onKeyDown={(e) => {
                  if (e.key === "Enter") e.currentTarget.blur();
                }}
              />
            </Field>
          </div>

          <ParkHint value={parkDraft ?? myPark} grid={myGrid} request={request} onPick={(p) => {
            setParkDraft(null);
            void request("log:set-station", { myPark: p.ref });
          }} />

          <form onSubmit={submit} className="space-y-2" data-testid="log-form">
            <div className="grid grid-cols-4 gap-2">
              <Field label="Callsign" className="col-span-2">
                <input
                  ref={callRef}
                  className={cn(input, "uppercase font-bold")}
                  data-testid="log-call"
                  autoComplete="off"
                  spellCheck={false}
                  value={draft.call}
                  onFocus={() => setInCallBox(true)}
                  onBlur={() => setInCallBox(false)}
                  onChange={(e) => {
                    setDraft({ ...draft, call: e.target.value });
                    setError("");
                  }}
                />
              </Field>
              <Field label="Sent">
                <input className={input} data-testid="log-rst-sent" value={draft.rstSent ?? defaultRst(logMode)}
                  onFocus={(e) => e.target.select()} onChange={(e) => setDraft({ ...draft, rstSent: e.target.value })} />
              </Field>
              <Field label="Rcvd">
                <input className={input} data-testid="log-rst-rcvd" value={draft.rstRcvd ?? defaultRst(logMode)}
                  onFocus={(e) => e.target.select()} onChange={(e) => setDraft({ ...draft, rstRcvd: e.target.value })} />
              </Field>
              <Field label="Their park" className="col-span-2">
                <input className={cn(input, "uppercase")} data-testid="log-their-park" value={draft.theirPark}
                  onChange={(e) => setDraft({ ...draft, theirPark: e.target.value })} />
              </Field>
              <Field label="Name" className="col-span-2">
                <input className={input} data-testid="log-name" value={name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
              </Field>
              <Field label="Their grid">
                <input className={cn(input, "uppercase")} data-testid="log-their-grid" maxLength={8} value={grid}
                  onChange={(e) => setDraft({ ...draft, grid: e.target.value })} />
              </Field>
              <div className="col-span-4 empty:hidden flex flex-col">
                <ParkHint value={draft.theirPark} grid={myGrid} request={request}
                  onPick={(p) => setDraft((d) => ({ ...d, theirPark: p.ref }))} />
              </div>
              <Field label="Comment" className="col-span-3">
                <input className={input} data-testid="log-comment" value={draft.comment}
                  onChange={(e) => setDraft({ ...draft, comment: e.target.value })} />
              </Field>
              <Field label={`MHz${band ? ` · ${band}` : ""}`} className="col-span-2">
                <input className={input} data-testid="log-freq" inputMode="decimal" value={freqText}
                  onChange={(e) => setDraft({ ...draft, freqMhz: e.target.value })} />
              </Field>
              <Field label="Mode" className="col-span-2">
                <select className={input} data-testid="log-mode" value={logMode}
                  onChange={(e) => setDraft({ ...draft, logMode: e.target.value })}>
                  {[...new Set([...LOG_MODES, logMode])].map((m) => <option key={m}>{m}</option>)}
                </select>
              </Field>
            </div>

            {!editing && (
              <VoiceFill
                socket={socket}
                call={draft.call}
                known={qsos.map((q) => q.call)}
                entry={entry}
                inCallBox={inCallBox}
                myCall={state.station.stationCallsign}
                onSuggest={suggest}
              />
            )}

            {isDupe && (
              <p role="alert" data-testid="log-dupe" className="text-xs font-bold text-amber-500">
                Duplicate: already logged today on {band} {logMode}
              </p>
            )}
            {!isDupe && previous.length > 0 && (
              <p data-testid="log-worked" className="text-xs text-muted">
                Worked before: {previous.length}× (last {utcDay(previous[previous.length - 1].time)})
              </p>
            )}
            {found && (found.dxcc || found.workedBefore) && (
              <p className="text-xs text-muted">
                Wavelog: {found.dxcc}{found.grid ? ` · ${found.grid}` : ""}{found.workedBefore ? " · worked before" : ""}
              </p>
            )}
            {error && <p role="alert" data-testid="log-error" className="text-xs text-red-500">{error}</p>}

            <div className="flex gap-2">
              <button
                type="submit"
                disabled={saving || !call}
                data-testid="log-submit"
                className="flex-1 py-1.5 rounded bg-emerald-600 text-white text-xs font-bold uppercase tracking-wide disabled:opacity-40"
              >
                {editing ? "Save changes" : "Log QSO"}
              </button>
              <button type="button" className={button} onClick={reset}>{editing ? "Cancel" : "Clear"}</button>
            </div>
          </form>

          <div className="flex items-center gap-2 flex-wrap">
            <button type="button" className={cn(button, "flex items-center gap-1")} data-testid="log-pota" onClick={() => setDialog("pota")}>
              <Upload size={11} /> POTA upload
            </button>
            <button type="button" className={button} onClick={toggleMap} data-testid="log-map-toggle" aria-pressed={showMap}>
              Map
            </button>
            <button type="button" className={button} onClick={() => setDialog("parks")} data-testid="log-parks">
              Parks
            </button>
            <button type="button" className={button} onClick={() => void spotMe()} title="Copy your frequency and mode, and open pota.app">
              Spot me
            </button>
            <button type="button" className={button} onClick={() => setDialog("spot-dx")} data-testid="log-spot-dx" title="Post a spot to the DX cluster">
              Spot DX
            </button>
            <span
              data-testid="log-sync"
              className={cn("ml-auto text-[0.625rem] font-bold uppercase", w?.failed || w?.syncError ? "text-amber-500" : "text-muted")}
            >
              {syncLabel}
            </span>
            {w?.hasToken && (w.failed > 0 || w.pending > 0) && (
              <button type="button" className={button} onClick={() => void request("log:sync-now", { retryFailed: true })}>
                Retry
              </button>
            )}
          </div>
          {spotNote && <p className="text-[0.625rem] text-muted break-words">{spotNote}</p>}
          {w?.hasToken && (w.syncError || w.stationError || w.radioError) && (
            <p className="text-[0.625rem] text-amber-500 break-words">{w.syncError || w.stationError || w.radioError}</p>
          )}

          {showMap && (
            <>
              <div className="flex gap-1">
                {(["contacts", "parks"] as const).map((view) => (
                  <button key={view} type="button" className={cn(button, mapView === view && "text-ink border-emerald-500")}
                    aria-pressed={mapView === view} data-testid={`log-map-${view}`} onClick={() => setMapView(view)}>
                    {view}
                  </button>
                ))}
              </div>
              {mapView === "parks" ? (
                <ParkMap socket={socket} request={request} myPark={park} myGrid={myGrid} />
              ) : (
                <>
                  <ContactMap home={home} contacts={mapped.contacts} focus={focus} />
                  {mapped.missing > 0 && (
                    <p className="text-[0.625rem] text-muted">{mapped.missing} without a position</p>
                  )}
                </>
              )}
            </>
          )}

          {recent.length > 0 && (
            <ul className="border-t border-line pt-1 max-h-40 overflow-y-auto custom-scrollbar">
              {recent.map((q) => (
                <li key={q.id} data-testid="log-row" className="flex items-center gap-2 py-0.5 text-[0.6875rem] font-mono">
                  <span className="text-muted" title={q.time}>
                    {utcDay(q.time) === today ? `${q.time.slice(11, 16)}z` : q.time.slice(5, 10)}
                  </span>
                  <span className="font-bold text-ink truncate">{q.call}</span>
                  <span className="text-muted truncate">{q.band} {logModeOf(q)}{q.theirPark ? ` ${q.theirPark}` : ""}</span>
                  <span className="ml-auto flex items-center gap-1 flex-shrink-0">
                    {q.sync === "error" && <span className="text-amber-500" title={q.syncError}>!</span>}
                    {q.changedSinceSync && (
                      <span className="text-amber-500" title="Edited after upload. Change it in Wavelog too.">edited</span>
                    )}
                    {confirmDelete === q.id ? (
                      <button type="button" className={cn(button, "text-red-500")} onClick={() => void remove(q.id)} onBlur={() => setConfirmDelete(null)}>
                        Delete?
                      </button>
                    ) : (
                      <>
                        <button type="button" aria-label={`Edit ${q.call}`} className="p-0.5 text-muted hover:text-ink" onClick={() => edit(q)}>
                          <Pencil size={11} />
                        </button>
                        <button type="button" aria-label={`Delete ${q.call}`} className="p-0.5 text-muted hover:text-red-500" onClick={() => setConfirmDelete(q.id)}>
                          <Trash2 size={11} />
                        </button>
                      </>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      {dialog === "parks" && (
        <Dialog title="Parks" onClose={() => setDialog(null)}>
          <ParksDialog socket={socket} request={request} canConfigure={canConfigure}
            place={park || myGrid} inputClass={input} buttonClass={button} />
        </Dialog>
      )}
      {dialog === "spot-dx" && (
        <Dialog title="Spot DX" onClose={() => setDialog(null)}>
          <SpotDxForm socket={socket} call={call} freqMhz={freqText}
            comment={[logMode, parseParks(draft.theirPark)[0] ?? ""].filter(Boolean).join(" ")}
            inputClass={input} buttonClass={button} />
        </Dialog>
      )}
      {dialog === "setup" && state && (
        <SetupDialog state={state} canConfigure={canConfigure} request={request} onClose={() => setDialog(null)} />
      )}
      {dialog === "pota" && <PotaDialog qsos={qsos} onClose={() => setDialog(null)} />}
    </PanelChrome>
  );
}
