import { Minus, Plus, Zap } from "lucide-react";
import { cn } from "../../utils";
import { POWER_LIMITS, type LicenceClass } from "../../utils/bandPlan";

interface Props {
  connected: boolean;
  /** Current setting as a fraction of the radio's maximum, if the radio reports it. */
  rfPower: number | undefined;
  maxWatts: number;
  setMaxWatts: (watts: number) => void;
  licence: LicenceClass;
  mode: string;
  setPower: (fraction: number) => void;
}

const PRESET_WATTS = [1, 5, 10, 20, 50, 100];

/** Reads and sets transmit power in watts, without going past the licence class limit. */
export default function PowerControl({ connected, rfPower, maxWatts, setMaxWatts, licence, mode, setPower }: Props) {
  const ssb = /^(PKT)?[UL]SB$/i.test(mode);
  const limit = licence === "none" ? maxWatts : Math.min(maxWatts, POWER_LIMITS[licence][ssb ? "ssb" : "other"]);
  const watts = rfPower === undefined || !Number.isFinite(rfPower) ? null : Math.round(rfPower * maxWatts);
  const set = (w: number) => setPower(Math.min(limit, Math.max(1, w)) / maxWatts);
  const step = maxWatts > 30 ? 5 : 1;
  const button = "px-2 py-1 rounded border border-line bg-app font-bold hover:border-emerald-500/50 disabled:opacity-40";

  return (
    <div className="flex flex-wrap items-center gap-1.5 text-xs" data-testid="power-control">
      <Zap size={12} className="text-amber-500" />
      <button type="button" className={button} disabled={!connected || watts === null} onClick={() => set(watts! - step)} aria-label="Less power"><Minus size={12} /></button>
      <span className={cn("min-w-[4.5rem] text-center font-bold", watts !== null && watts > limit && "text-red-500")} data-testid="power-watts" title="The radio's power setting, not a measurement">
        {watts === null ? "- W" : `~${watts} W`}
      </span>
      <button type="button" className={button} disabled={!connected || watts === null || watts >= limit} onClick={() => set(watts! + step)} aria-label="More power"><Plus size={12} /></button>
      {PRESET_WATTS.filter(w => w <= limit).map(w => (
        <button
          key={w}
          type="button"
          disabled={!connected}
          onClick={() => set(w)}
          className={cn(button, watts === w && "bg-emerald-500 border-emerald-500 text-white")}
        >{w} W</button>
      ))}
      <label className="ml-auto flex items-center gap-1 text-[0.625rem] text-muted">
        Radio max
        <input
          type="number"
          min={1}
          max={2000}
          value={maxWatts}
          onChange={e => setMaxWatts(Number(e.target.value))}
          className="w-14 bg-app border border-line rounded px-1 py-0.5 text-xs"
          aria-label="Radio maximum watts"
        />
        W
      </label>
    </div>
  );
}
