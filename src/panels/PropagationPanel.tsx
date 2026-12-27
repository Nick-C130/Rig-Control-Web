import React, { useEffect, useMemo, useState } from "react";
import { cn } from "../utils";
import BandConditionsStrip from "../components/BandConditionsStrip";
import BandForecast from "../components/BandForecast";
import { usePskReporter, type FeedStatus } from "../hooks/usePskReporter";
import { useLogbook } from "../hooks/useLogbook";
import type { Socket } from "socket.io-client";
import { WORLD_LAND_PATH } from "../assets/worldLand";
import {
  PROPAGATION_BANDS, distanceKm, greatCirclePath, gridToLatLon, isDaylight, mapX,
  matchesScope, normalizeCall, normalizeGrid, remoteEnd, type SpotScope, type Station,
} from "../utils/propagation";
import type { SolarData } from "../types/solar";

const BAND_COLOR: Record<string, string> = {
  "160m": "#a16207", "80m": "#a855f7", "60m": "#6366f1", "40m": "#3b82f6", "30m": "#06b6d4",
  "20m": "#22c55e", "17m": "#84cc16", "15m": "#eab308", "12m": "#f97316", "10m": "#ef4444",
};
const OTHER_BAND_COLOR = "#9ca3af";

const AGES = [15, 30, 60];
const SCOPES: Array<[SpotScope, string]> = [["all", "All"], ["mine", "My call"], ["out", "From my grid"], ["in", "Into my grid"]];
const STATUS_LABEL: Record<FeedStatus, string> = {
  off: "Not set up", connecting: "Connecting…", live: "Live", offline: "Offline, retrying",
};

function useNow(intervalMs: number): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

interface StationFormProps {
  station: Station;
  loginCallsign: string;
  onSave: (station: Station) => void;
}

function StationForm({ station, loginCallsign, onSave }: StationFormProps) {
  const [call, setCall] = useState(station.call ?? normalizeCall(loginCallsign) ?? "");
  const [grid, setGrid] = useState(station.grid ?? "");
  const [error, setError] = useState("");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const next = { call: normalizeCall(call), grid: normalizeGrid(grid) };
    if (call.trim() && !next.call) return setError("That callsign doesn't look right.");
    if (grid.trim() && !next.grid) return setError("Use a 4 or 6 character grid, for example QF56 or QF56od.");
    if (!next.call && !next.grid) return setError("Enter your callsign, your grid, or both.");
    onSave(next);
  };

  const input = "w-24 bg-panel-2 border border-line rounded px-1.5 py-1 text-ink uppercase";
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-2">
      <label className="flex flex-col text-muted">
        Callsign
        <input className={input} value={call} maxLength={15} onChange={e => setCall(e.target.value)} />
      </label>
      <label className="flex flex-col text-muted">
        Grid square
        <input className={input} value={grid} maxLength={6} onChange={e => setGrid(e.target.value)} />
      </label>
      <button type="submit" aria-label="Save station" className="px-2 py-1 rounded font-bold uppercase bg-sky-600 text-white">Save</button>
      {error && <p className="w-full text-red-400">{error}</p>}
    </form>
  );
}

interface Props {
  socket: Socket | null;
  solarData: SolarData | null;
  /** The logged-in user's callsign; prefills the station form. */
  callsign?: string;
}

function PropagationPanel({ socket, solarData, callsign = "" }: Props) {
  // The station callsign and grid are the logbook's, shared by everyone on this server.
  const { state: log, request } = useLogbook(socket);
  const call = normalizeCall(log?.station.stationCallsign ?? "");
  const grid = normalizeGrid((log?.station.myGrid ?? "").slice(0, 6));
  const station = useMemo(() => ({ call, grid }), [call, grid]);
  const [editing, setEditing] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [scope, setScope] = useState<SpotScope>("all");
  const [band, setBand] = useState("all");
  const [maxAge, setMaxAge] = useState(AGES[1]);
  const { spots, status } = usePskReporter(socket, station);
  const now = useNow(30_000);

  const home = useMemo(() => (station.grid ? gridToLatLon(station.grid) : null), [station.grid]);
  const centerLon = home?.lon ?? 0;
  const configured = !!(station.call || station.grid);

  const save = async (next: Station) => {
    // Only send what changed to the value shown, so a longer logbook grid isn't cut down.
    const reply = await request("log:set-station", {
      ...(next.call !== station.call && { stationCallsign: next.call ?? "" }),
      ...(next.grid !== station.grid && { myGrid: next.grid ?? "" }),
    });
    if (!reply.ok) return setSaveError(reply.error ?? "Could not save.");
    setSaveError("");
    setScope("all");
    setEditing(false);
  };

  // A spot with no usable far-end grid can't be drawn but is still listed.
  const paths = useMemo(() => spots
    .filter(s => s.time >= now - maxAge * 60_000 && matchesScope(s, station, scope) && (band === "all" || s.band === band))
    .sort((a, b) => b.time - a.time)
    .map(spot => {
      const remote = remoteEnd(spot, station);
      const to = gridToLatLon(remote.grid);
      // My own end: the far station's counterpart, falling back to my saved grid.
      const nearGrid = remote.outbound ? spot.senderGrid : spot.receiverGrid;
      const from = gridToLatLon(nearGrid) ?? home;
      return { spot, remote, from, to, km: from && to ? Math.round(distanceKm(from, to)) : null };
    }), [spots, station, scope, band, maxAge, now, home]);

  const heardBands = PROPAGATION_BANDS.filter(b => spots.some(s => s.band === b));
  const select = "bg-panel-2 border border-line rounded px-1 py-0.5 text-ink";

  return (
    <div className="flex flex-col gap-1.5 p-2 text-[0.625rem] font-mono">
      <BandConditionsStrip solarData={solarData} isDay={home ? isDaylight(home, new Date(now)) : null} />

      {!log ? (
        <p className="text-muted">Loading station settings…</p>
      ) : !configured || editing ? (
        <>
          <p className="text-muted">
            Enter your callsign and grid to see who is hearing whom right now. This connects to PSK Reporter over the internet.
          </p>
          <StationForm station={station} loginCallsign={callsign} onSave={save} />
          {saveError && <p className="text-red-400">{saveError}</p>}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className={cn("font-bold", status === "live" ? "text-emerald-400" : "text-amber-400")} data-testid="psk-status">
              {STATUS_LABEL[status]}
            </span>
            <button onClick={() => setEditing(true)} title="Change callsign or grid" className="underline text-muted hover:text-ink">
              {[station.call, station.grid].filter(Boolean).join(" · ")}
            </button>
            <span className="flex-1" />
            <select aria-label="Which paths" className={select} value={scope} onChange={e => setScope(e.target.value as SpotScope)}>
              {SCOPES
                .filter(([s]) => s === "all" || (s === "mine" ? station.call : station.grid))
                .map(([s, label]) => <option key={s} value={s}>{label}</option>)}
            </select>
            <select aria-label="Band" className={select} value={band} onChange={e => setBand(e.target.value)}>
              <option value="all">All bands</option>
              {PROPAGATION_BANDS.filter(b => b === band || heardBands.includes(b)).map(b => <option key={b} value={b}>{b}</option>)}
            </select>
            <select aria-label="Age" className={select} value={maxAge} onChange={e => setMaxAge(Number(e.target.value))}>
              {AGES.map(a => <option key={a} value={a}>{a} min</option>)}
            </select>
          </div>

          <svg viewBox="0 0 360 180" role="img" aria-label="Map of reception paths" data-testid="psk-map"
            className="w-full h-auto rounded border border-line bg-panel-2">
            {/* Copies of the land so the map can be centred on the station's longitude. */}
            {[-360, 0, 360].map(offset => (
              <path key={offset} d={WORLD_LAND_PATH} fillRule="evenodd" className="fill-ink/15"
                transform={`translate(${offset - (((centerLon % 360) + 360) % 360)} 0)`} />
            ))}
            {paths.map(({ spot, remote, from, to }) => to && (
              <g key={spot.id}>
                {from && (
                  <path d={greatCirclePath(from, to, centerLon)} fill="none" strokeWidth={0.5} strokeOpacity={0.55}
                    stroke={BAND_COLOR[spot.band] ?? OTHER_BAND_COLOR} />
                )}
                <circle cx={mapX(to.lon, centerLon)} cy={90 - to.lat} r={1.6} fill={BAND_COLOR[spot.band] ?? OTHER_BAND_COLOR}>
                  <title>{`${remote.call} ${remote.grid} · ${spot.band} ${spot.mode}`}</title>
                </circle>
              </g>
            ))}
            {home && (
              <circle cx={mapX(home.lon, centerLon)} cy={90 - home.lat} r={2.4} className="fill-ink stroke-panel" strokeWidth={0.8}>
                <title>{station.grid}</title>
              </circle>
            )}
          </svg>

          {heardBands.length > 0 && (
            <div className="flex flex-wrap gap-x-2">
              {heardBands.map(b => (
                <span key={b} className="flex items-center gap-1 text-muted">
                  <span className="inline-block w-2 h-2 rounded-full" style={{ background: BAND_COLOR[b] }} />{b}
                </span>
              ))}
            </div>
          )}

          {paths.length === 0 ? (
            <p className="text-muted">
              No reports in this window yet. Spots appear as they happen, so give it a few minutes.
            </p>
          ) : (
            <div className="max-h-40 overflow-y-auto custom-scrollbar border border-line rounded">
              <table className="w-full text-left">
                <thead className="bg-panel-2 text-muted sticky top-0">
                  <tr>
                    {["From", "Heard by", "Band", "Mode", "SNR", "km", "Age"].map(h => <th key={h} className="px-1 font-normal">{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {paths.slice(0, 50).map(({ spot, km }) => (
                    <tr key={spot.id} className="text-ink even:bg-panel-2">
                      <td className="px-1">{spot.senderCall}</td>
                      <td className="px-1">{spot.receiverCall}</td>
                      <td className="px-1">{spot.band}</td>
                      <td className="px-1">{spot.mode}</td>
                      <td className="px-1">{spot.snr ?? "–"}</td>
                      <td className="px-1">{km ?? "–"}</td>
                      <td className="px-1">{Math.max(0, Math.floor((now - spot.time) / 60_000))}m</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-muted">
            {paths.length} report{paths.length === 1 ? "" : "s"}. Observed reception, mostly digital modes, not a promise for SSB.
          </p>
        </>
      )}

      {log && <BandForecast home={home} solarData={solarData} stationPower={log.station.txPower} now={now} />}

      <p className="text-[0.55rem] text-faint-2">
        Band ratings: hamqsl.com (N0NBH). Reports: PSK Reporter (Philip Gladstone) via the MQTT feed by Tom Fanning M0LTE. Map: Natural Earth.
      </p>
    </div>
  );
}

export default React.memo(PropagationPanel);
