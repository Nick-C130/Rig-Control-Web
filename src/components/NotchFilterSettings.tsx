import { useState, useSyncExternalStore, type MutableRefObject } from "react";
import { cn } from "../utils";
import {
  getNotch, setNotch, subscribeNotch, listenForTone,
  NOTCH_MIN_HZ, NOTCH_MAX_HZ, NOTCH_WIDTHS,
} from "../utils/notchFilter";

/** Notch filter controls for the received audio, shown in Audio Settings. */
export default function NotchFilterSettings({ analyserNodeRef, canListen }: {
  analyserNodeRef: MutableRefObject<AnalyserNode | null>;
  /** Received audio is running and unmuted here, so there is something to search. */
  canListen: boolean;
}) {
  const notch = useSyncExternalStore(subscribeNotch, getNotch);
  const [finding, setFinding] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const find = async () => {
    const analyser = analyserNodeRef.current;
    if (!analyser) return;
    setFinding(true);
    setMessage(null);
    const hz = await listenForTone(analyser);
    setFinding(false);
    if (hz === null) {
      setMessage("No steady tone found.");
    } else {
      setNotch({ enabled: true, freq: hz });
      setMessage(`Notching ${hz} Hz.`);
    }
  };

  return (
    <div className="space-y-2 pt-1">
      <label className="flex items-center justify-between gap-3">
        <span className="text-[0.625rem] uppercase text-faint font-bold">Notch filter (this computer)</span>
        <input
          type="checkbox"
          aria-label="Notch filter"
          checked={notch.enabled}
          onChange={e => setNotch({ enabled: e.target.checked })}
        />
      </label>
      <div className="flex items-center gap-3">
        <input
          type="range" min={NOTCH_MIN_HZ} max={NOTCH_MAX_HZ} step={5}
          aria-label="Notch frequency"
          value={notch.freq}
          onChange={e => setNotch({ freq: Number(e.target.value) })}
          className="flex-1 accent-blue-500"
        />
        <input
          type="number" min={NOTCH_MIN_HZ} max={NOTCH_MAX_HZ}
          aria-label="Notch frequency in Hz"
          // Applied on Enter or blur: clamping each keystroke would block typing.
          key={notch.freq}
          defaultValue={notch.freq}
          onBlur={e => { if (e.target.value) setNotch({ freq: Number(e.target.value) }); }}
          onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }}
          className="w-20 bg-app border border-line rounded-lg px-2 py-1 text-xs"
        />
        <span className="text-xs text-muted">Hz</span>
      </div>
      <div className="flex items-center gap-2">
        <div className="grid grid-cols-3 gap-1 bg-app rounded-lg p-1 border border-line flex-1">
          {NOTCH_WIDTHS.map(w => (
            <button
              key={w.hz}
              type="button"
              aria-pressed={notch.width === w.hz}
              onClick={() => setNotch({ width: w.hz })}
              className={cn(
                "py-1 rounded text-[0.625rem] font-semibold",
                notch.width === w.hz ? "bg-emerald-600 text-white" : "text-muted hover:text-ink"
              )}
            >
              {w.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={find}
          disabled={!canListen || finding}
          title={canListen ? "Set the notch to the steadiest tone in the received audio" : "Join audio and unmute it first"}
          className="px-3 py-1.5 rounded-lg text-[0.625rem] uppercase font-bold bg-blue-500/20 text-blue-400 border border-blue-500/30 disabled:opacity-40 disabled:cursor-not-allowed"
        >
          {finding ? "Listening…" : "Find tone"}
        </button>
      </div>
      {message && <p role="status" className="text-[0.625rem] text-muted">{message}</p>}
    </div>
  );
}
