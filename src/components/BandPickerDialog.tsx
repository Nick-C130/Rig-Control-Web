// Band picker, stage 0: start a recording when you arrive, stop it when you pack
// up, and see what was collected. Ranking bands comes in a later stage.
import React, { useCallback, useEffect, useState } from "react";
import type { Socket } from "socket.io-client";
import { X } from "lucide-react";
import {
  ANTENNAS, type Antenna, type BandPickerState, type Setup, type Summary,
} from "../../server/bandpicker/types";

const ANTENNA_LABELS: Record<Antenna, string> = {
  efhw: "EFHW", dipole: "Dipole", vertical: "Vertical", other: "Other",
};
const REPLY_TIMEOUT_MS = 20_000;

export interface BandPickerDialogProps {
  socket: Socket | null;
  onClose(): void;
  /** Tuning from a ranked band arrives with stage 1. */
  onPick(freqHz: number, mode: string): void;
  /** The radio's power, when the app knows it. */
  currentPowerWatts: number | null;
}

const field = "bg-app border border-line rounded px-2 py-1 text-xs text-ink w-full";
const button = "px-3 py-1.5 rounded text-xs font-bold border border-line text-ink hover:bg-ink/10 disabled:opacity-40";
const cell = "px-2 py-1 text-left whitespace-nowrap";

const day = (at: number) => new Date(at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const signed = (v: number | null) => (v === null ? "–" : `${v > 0 ? "+" : ""}${v.toFixed(0)}`);

export default function BandPickerDialog({ socket, onClose, currentPowerWatts }: BandPickerDialogProps) {
  const [state, setState] = useState<BandPickerState | null>(null);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [draft, setDraft] = useState<Setup | null>(null);
  const [error, setError] = useState("");

  const request = useCallback(
    (event: string, data: unknown = {}): Promise<any> =>
      new Promise(resolve => {
        if (!socket) return resolve({ ok: false, error: "Not connected to the app" });
        socket.timeout(REPLY_TIMEOUT_MS).emit(event, data, (err: unknown, reply: any) =>
          resolve(err ? { ok: false, error: "The app did not answer" } : reply));
      }),
    [socket],
  );

  useEffect(() => {
    if (!socket) return;
    const onState = (next: BandPickerState) => setState(next);
    socket.on("bandpicker:state", onState);
    void request("bandpicker:get").then(reply => {
      if (reply.ok) setState(reply.state);
      else setError(reply.error ?? "");
    });
    return () => { socket.off("bandpicker:state", onState); };
  }, [socket, request]);

  const recording = state?.recording ?? null;
  const setup: Setup | null = draft ?? (state && (recording ? state.lastSetup : {
    ...state.lastSetup,
    powerW: currentPowerWatts ?? state.lastSetup.powerW,
  }));
  const changed = !!recording && !!draft && (
    draft.antenna !== recording.antenna || draft.hang !== recording.hang || draft.powerW !== recording.powerW);

  const act = async (event: string, data?: unknown) => {
    const reply = await request(event, data);
    setError(reply.ok ? "" : reply.error ?? "Something went wrong");
    if (reply.ok) setDraft(null);
  };

  const showSummary = async () => {
    const reply = await request("bandpicker:summary");
    setError(reply.ok ? "" : reply.error ?? "Something went wrong");
    if (reply.ok) setSummary(reply.summary);
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 bg-black/80 backdrop-blur-sm overflow-y-auto">
      <div role="dialog" aria-label="Band picker" className="w-full max-w-2xl bg-panel border border-line rounded-xl p-4 space-y-3 text-xs text-ink">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold uppercase tracking-widest">Band picker</h2>
          <button onClick={onClose} aria-label="Close" className="p-1 text-muted hover:text-ink"><X size={16} /></button>
        </div>
        <p className="text-muted">
          Stage 0 records who PSK Reporter says is hearing you and stations near you. It only listens: it never
          keys or tunes the radio. It needs internet, and keeps recording if you close this window.
        </p>

        {state && setup && (
          <>
            <p>
              Station <b>{state.station.call || "not set"}</b> at <b>{state.station.grid || "no grid"}</b>
              <span className="text-muted"> (change these in the logbook)</span>
            </p>
            <div className="grid grid-cols-3 gap-2">
              <label className="space-y-1">
                <span className="text-muted">Antenna</span>
                <select className={field} value={setup.antenna}
                  onChange={e => setDraft({ ...setup, antenna: e.target.value as Antenna })}>
                  {ANTENNAS.map(a => <option key={a} value={a}>{ANTENNA_LABELS[a]}</option>)}
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-muted">How it's hung</span>
                <input className={field} value={setup.hang} maxLength={100} placeholder="8 m, north-south"
                  onChange={e => setDraft({ ...setup, hang: e.target.value })} />
              </label>
              <label className="space-y-1">
                <span className="text-muted">Power (W)</span>
                <input className={field} type="number" min={1} max={1500} value={setup.powerW || ""}
                  onChange={e => setDraft({ ...setup, powerW: Number(e.target.value) })} />
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {recording ? (
                <>
                  <button className={button} onClick={() => act("bandpicker:stop")}>Stop recording</button>
                  <button className={button} disabled={!changed} onClick={() => act("bandpicker:setup", setup)}>
                    Save antenna change
                  </button>
                </>
              ) : (
                <button className={button} onClick={() => act("bandpicker:start", setup)}>Start recording</button>
              )}
              <button className={button} onClick={showSummary}>Show results</button>
            </div>

            {recording && (
              <div className="border border-line rounded p-2 space-y-1" role="status">
                <p className={recording.feedUp ? "text-emerald-400" : "text-amber-400"}>
                  {recording.feedUp ? "Recording" : "Waiting for PSK Reporter. Check your internet."}
                </p>
                <p>
                  {recording.reportsOfMe} reports of you, {recording.nearbyReports} of nearby stations,
                  {" "}{recording.transmissions} FT8 transmissions seen.
                </p>
                <p className="text-muted">
                  Reports can be about 5 minutes late, so wait that long after your last CQ before stopping.
                </p>
              </div>
            )}
            {state.notice && <p className="text-amber-400">{state.notice}</p>}
          </>
        )}
        {error && <p role="alert" className="text-red-400">{error}</p>}

        {summary && <Results summary={summary} />}

        {!!state?.sessions.length && (
          <div className="space-y-1">
            <h3 className="font-bold uppercase text-muted">Past sessions</h3>
            {state.sessions.map(s => (
              <div key={s.id} className="flex items-center justify-between gap-2 border-t border-line/40 py-1">
                <span>
                  {day(s.startedAt)} · {s.grid} · {ANTENNA_LABELS[s.antenna]} · {s.reportsOfMe} reports of you
                </span>
                <button className={button}
                  onClick={() => window.confirm("Delete this session's recording?") && act("bandpicker:delete", { id: s.id })}>
                  Delete
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function Results({ summary }: { summary: Summary }) {
  if (!summary.setups.length) return <p className="text-muted">Nothing recorded yet.</p>;
  const antennas = new Set(summary.setups.map(s => s.antenna));
  return (
    <div className="space-y-3">
      <div className="border border-line rounded p-2 space-y-1">
        <p className="font-bold">Bands with 10 or more receivers hearing nearby stations in 15 minutes</p>
        {summary.gate.map(g => (
          <p key={g.radiusKm}>Within {g.radiusKm} km: {g.bands.join(", ") || "none yet"}</p>
        ))}
        <p className="text-muted">The next stage needs at least three.</p>
      </div>
      {antennas.size === 1 && (
        <p className="text-muted">
          Only your {ANTENNA_LABELS[[...antennas][0]]} has been recorded. That's fine: its results stand on their
          own, and nothing is assumed about other antennas.
        </p>
      )}
      {summary.setups.map((s, i) => (
        <div key={i} className="space-y-1 overflow-x-auto">
          <h3 className="font-bold">
            {ANTENNA_LABELS[s.antenna]}{s.hang && `, ${s.hang}`} · {s.powerW} W · {s.grid}
            <span className="text-muted font-normal"> ({s.sessions} {s.sessions === 1 ? "session" : "sessions"}, {s.transmissions} transmissions)</span>
          </h3>
          <table className="w-full font-mono text-[0.6875rem]">
            <thead className="text-muted">
              <tr>
                {["Band", "Heard you", "Missed you", "Nearby peak", "Compared", "vs nearby (dB)", "Scatter (dB)"]
                  .map(h => <th key={h} className={cell}>{h}</th>)}
              </tr>
            </thead>
            <tbody>
              {s.bands.map(b => (
                <tr key={b.band} className="border-t border-line/40">
                  <td className={cell}>{b.band}</td>
                  <td className={cell}>{b.receiversOfMe}</td>
                  <td className={cell}>{s.transmissions ? b.missed : "–"}</td>
                  <td className={cell}>{b.nearbyPeak}</td>
                  <td className={cell}>{b.compared}</td>
                  <td className={cell}>{signed(b.medianDiff)}{b.medianDiff !== null && b.compared < 5 ? " (too few)" : ""}</td>
                  <td className={cell}>{b.scatter === null ? "–" : b.scatter.toFixed(0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
      <p className="text-muted">
        “Heard you” counts receivers. “vs nearby” is your signal against stations within {summary.radiusKm} km at
        the same receiver; their power and antennas are unknown.
      </p>
    </div>
  );
}
