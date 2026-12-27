import { useEffect, useState, useSyncExternalStore } from "react";
import type { Socket } from "socket.io-client";
import { cn } from "../utils";
import {
  AUTO_LEVELS, HANG_SECONDS, PRE_ROLL_SECONDS, downloadClip, downloadUnsaved, getAutoRecord,
  setAutoRecord, subscribeAutoRecord,
} from "../utils/rxAutoRecorder";
import type { RxClipList } from "../../server/rxClips";

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function LevelSelect() {
  const { settings } = useSyncExternalStore(subscribeAutoRecord, getAutoRecord);
  return (
    <select
      value={settings.level}
      onChange={e => setAutoRecord({ level: Number(e.target.value) })}
      onClick={e => e.stopPropagation()}
      aria-label="Auto-record S level"
      title="Recording starts when the S meter reaches this level"
      className="bg-app border border-line rounded-lg text-[0.625rem] px-1 py-0.5"
    >
      {AUTO_LEVELS.map(l => <option key={l.db} value={l.db}>{l.label}</option>)}
    </select>
  );
}

/** The Audio Feed header: the Auto switch, its level, and anything that needs saying. */
export function AutoRecordButtons() {
  const { settings, seconds, unsaved, error } = useSyncExternalStore(subscribeAutoRecord, getAutoRecord);
  const recording = seconds !== null;
  return (
    <div className="flex items-center gap-1">
      <button
        onClick={() => setAutoRecord({ enabled: !settings.enabled })}
        aria-pressed={settings.enabled}
        data-testid="auto-record"
        className={cn(
          "px-1.5 py-0.5 rounded-lg text-[0.5rem] uppercase font-bold border transition-all",
          recording ? "bg-red-500/10 text-red-500 border-red-500/30"
            : settings.enabled ? "bg-emerald-500/10 text-emerald-500 border-emerald-500/30"
            : "text-muted border-line hover:bg-line"
        )}
        title={settings.enabled
          ? "Auto-record is on: receive audio is saved while the S meter is at or above the level. Your own transmissions are left out."
          : "Record by itself when the S meter reaches a level you choose"}
      >
        {recording ? `Auto ${clock(seconds)}` : "Auto"}
      </button>
      {settings.enabled && <LevelSelect />}
      {unsaved.length > 0 && (
        <button
          onClick={downloadUnsaved}
          className="px-1.5 py-0.5 rounded-lg text-[0.5rem] uppercase font-bold border bg-amber-500/10 text-amber-500 border-amber-500/30"
          title={`${error} Click to download ${unsaved.length === 1 ? "the clip" : `${unsaved.length} clips`} before closing this page.`}
        >
          Not saved ({unsaved.length})
        </button>
      )}
    </div>
  );
}

/** Auto-record in Audio Settings, with the latest saved clips. */
export function AutoRecordSettings({ socket }: { socket: Socket | null }) {
  const { settings, seconds } = useSyncExternalStore(subscribeAutoRecord, getAutoRecord);
  const [saved, setSaved] = useState<RxClipList | null>(null);
  const recording = seconds !== null;

  useEffect(() => {
    if (!socket) return;
    // A moment after a clip ends, so the list includes it.
    const timer = setTimeout(() => socket.emit("rx-clip:list", (list: RxClipList) => setSaved(list)), recording ? 0 : 500);
    return () => clearTimeout(timer);
  }, [socket, recording]);

  const download = (name: string) => socket?.emit("rx-clip:get", name, (r: { data?: ArrayBuffer }) => {
    if (r.data) downloadClip(name, new Blob([r.data], { type: "audio/wav" }));
  });

  return (
    <div className="space-y-2 pt-1">
      <label className="flex items-center justify-between gap-3">
        <span className="text-[0.625rem] uppercase text-faint font-bold">Auto-record on S level</span>
        <input
          type="checkbox"
          aria-label="Auto-record"
          checked={settings.enabled}
          onChange={e => setAutoRecord({ enabled: e.target.checked })}
        />
      </label>
      <div className="flex items-center gap-3">
        <span className="text-xs text-muted">Start at</span>
        <LevelSelect />
      </div>
      <p className="text-[0.625rem] text-faint">
        Each clip includes the {PRE_ROLL_SECONDS} seconds before the signal and ends {HANG_SECONDS} seconds after it
        drops. Your own transmissions are left out. Audio has to be joined in this window.
      </p>
      {saved && saved.clips.length > 0 && (
        <div className="space-y-1">
          <p className="text-[0.625rem] text-faint break-all">Saved on the radio computer in {saved.dir}</p>
          <ul className="max-h-32 overflow-y-auto">
            {saved.clips.map(c => (
              <li key={c.name} className="flex items-center justify-between gap-2 text-xs text-muted">
                <span>{c.name} ({clock(Math.round(c.bytes / 96000))})</span>
                <button type="button" onClick={() => download(c.name)} className="underline">Download</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
