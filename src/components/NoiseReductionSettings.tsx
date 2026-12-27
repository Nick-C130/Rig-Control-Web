import { useSyncExternalStore } from "react";
import { cn } from "../utils";
import {
  getNoiseReduction, setNoiseReduction, subscribeNoiseReduction, getNoiseStatus, subscribeNoiseStatus,
  NOISE_METHODS, NR_MIN_DB, NR_MAX_DB,
} from "../utils/noiseReduction";

/** Noise reduction controls for the received audio, shown in Audio Settings. */
export default function NoiseReductionSettings() {
  const nr = useSyncExternalStore(subscribeNoiseReduction, getNoiseReduction);
  const status = useSyncExternalStore(subscribeNoiseStatus, getNoiseStatus);
  return (
    <div className="space-y-2 pt-1">
      <label className="flex items-center justify-between gap-3">
        <span className="text-[0.625rem] uppercase text-faint font-bold">Noise reduction (this computer)</span>
        <input
          type="checkbox"
          aria-label="Noise reduction"
          checked={nr.enabled}
          onChange={e => setNoiseReduction({ enabled: e.target.checked })}
        />
      </label>
      <div className="flex items-center gap-3">
        <span className="text-xs text-muted">Weak</span>
        <input
          type="range" min={NR_MIN_DB} max={NR_MAX_DB} step={1}
          aria-label="Noise reduction strength"
          aria-valuetext={`Up to ${nr.cutDb} dB`}
          value={nr.cutDb}
          onChange={e => setNoiseReduction({ cutDb: Number(e.target.value) })}
          className="flex-1 accent-blue-500"
        />
        <span className="text-xs text-muted">Strong</span>
        <span className="text-xs text-muted w-10 text-right">{nr.cutDb} dB</span>
      </div>
      <div className="grid grid-cols-3 gap-1 bg-app rounded-lg p-1 border border-line">
        {NOISE_METHODS.map(m => (
          <button
            key={m.id}
            type="button"
            aria-pressed={nr.method === m.id}
            onClick={() => setNoiseReduction({ method: m.id })}
            className={cn(
              "py-1 rounded text-[0.625rem] font-semibold",
              nr.method === m.id ? "bg-emerald-600 text-white" : "text-muted hover:text-ink"
            )}
          >
            {m.label}
          </button>
        ))}
      </div>
      {status && <p role="status" className="text-[0.625rem] text-muted">{status}</p>}
      <p className="text-[0.625rem] text-faint">
        For voice. Only what you hear changes: FT8, CW decoding, WSJT-X, the waterfall and recordings get the
        original audio. If weak voices sound hollow, move it towards Weak.
        The AI choices are on trial: they use more battery, add a short delay and can drop weak words.
      </p>
    </div>
  );
}
