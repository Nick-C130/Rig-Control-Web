import React, { useState } from "react";
import type { Socket } from "socket.io-client";
import { useParksState } from "../hooks/useParks";
import type { LogReply } from "../hooks/useLogbook";

const DISTANCES_KM = [25, 50, 100, 250, 500];
/** Wide borders over a slow link take minutes. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;

/** Downloading the park list and borders, to be done at home before going out. */
export default function ParksDialog({ socket, request, canConfigure, place, inputClass, buttonClass }: {
  socket: Socket | null;
  request: (event: string, data?: unknown, timeoutMs?: number) => Promise<LogReply>;
  canConfigure: boolean;
  /** Where to centre the borders unless changed: my park, else my grid. */
  place: string;
  inputClass: string;
  buttonClass: string;
}) {
  const state = useParksState(socket, request);
  const [centre, setCentre] = useState(place);
  const [radius, setRadius] = useState(100);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [working, setWorking] = useState(false);

  const run = async (event: string, data: unknown, done: (reply: LogReply) => string) => {
    setMessage(null);
    setWorking(true);
    const reply = await request(event, data, DOWNLOAD_TIMEOUT_MS);
    setWorking(false);
    setMessage(reply.ok ? { error: false, text: done(reply) } : { error: true, text: reply.error ?? "Download failed" });
  };

  if (!state) return <p className="text-faint">Loading…</p>;
  const busy = working || !!state.busy;

  return (
    <div className="space-y-3" data-testid="parks-dialog">
      <p className="text-muted">Download these while you have internet. They stay on this computer and work without it.</p>
      <div className="space-y-1">
        <p data-testid="parks-list-status">
          {state.count ? `${state.count} Australian parks, downloaded ${state.listAt.slice(0, 10)}` : "No park list yet"}
        </p>
        <button type="button" className={buttonClass} disabled={busy || !canConfigure} data-testid="parks-get-list"
          onClick={() => void run("parks:download-list", {}, (r) => `${r.count} parks downloaded`)}>
          {state.count ? "Update park list" : "Download park list"}
        </button>
      </div>
      <div className="space-y-1 border-t border-line pt-2">
        <p data-testid="parks-border-status">
          {state.borderCount ? `Borders for ${state.borderCount} parks` : "No borders yet"}
          {state.areas.map((a) => (
            <span key={a.at} className="block text-muted">
              {a.radiusKm} km around {a.lat.toFixed(2)}, {a.lon.toFixed(2)} on {a.at.slice(0, 10)}
            </span>
          ))}
        </p>
        <div className="flex items-center gap-2">
          <select className={inputClass} aria-label="Distance" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
            {DISTANCES_KM.map((km) => <option key={km} value={km}>{km} km</option>)}
          </select>
          <span>around</span>
          <input className={`${inputClass} uppercase`} aria-label="Centre (park or grid)" data-testid="parks-centre"
            placeholder="AU-0001 or QF56" value={centre} onChange={(e) => setCentre(e.target.value)} />
        </div>
        <button type="button" className={buttonClass} disabled={busy || !canConfigure || !state.count || !centre.trim()}
          data-testid="parks-get-borders"
          onClick={() => void run("parks:download-borders", { place: centre, radiusKm: radius },
            (r) => `Borders found for ${r.matched} of ${r.parks} parks. The rest show as a point.`)}>
          Download borders
        </button>
        <p className="text-muted">
          State forests and some other parks are not in the government's protected area data, so they have no border.
        </p>
      </div>
      {!canConfigure && <p className="text-muted">Only an admin can download.</p>}
      {state.busy && <p role="status" className="text-muted">{state.busy}</p>}
      {message && <p role="status" className={message.error ? "text-red-500" : "text-emerald-500"}>{message.text}</p>}
    </div>
  );
}
