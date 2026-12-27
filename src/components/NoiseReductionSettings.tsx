import { useSyncExternalStore } from "react";
import {
  getNoiseReduction, setNoiseReduction, subscribeNoiseReduction, NR_MIN_DB, NR_MAX_DB,
} from "../utils/noiseReduction";

/** Noise reduction controls for the received audio, shown in Audio Settings. */
export default function NoiseReductionSettings() {
  const nr = useSyncExternalStore(subscribeNoiseReduction, getNoiseReduction);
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
      <p className="text-[0.625rem] text-faint">
        For voice. Only what you hear changes: FT8, CW decoding, WSJT-X, the waterfall and recordings get the
        original audio. If weak voices sound hollow, move it towards Weak.
      </p>
    </div>
  );
}
