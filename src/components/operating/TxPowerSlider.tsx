import { useContext } from "react";
import { cn } from "../../utils";
import { OperatingContext } from "./OperatingContext";

/** Transmit power, always in reach under the frequency. Shares its setting with RF Levels. */
export default function TxPowerSlider() {
  const ctx = useContext(OperatingContext);
  if (!ctx) return null;
  const { connected, radioMaxWatts, powerLimitWatts, powerRange, powerSetting, setPowerSetting } = ctx;
  const max = Math.min(powerRange.max * radioMaxWatts, powerLimitWatts);
  const watts = Math.round(powerSetting * radioMaxWatts);
  return (
    <label className="flex items-center gap-2">
      <span className="text-xs font-bold uppercase text-muted whitespace-nowrap">TX power</span>
      <input
        type="range"
        min={Math.round(powerRange.min * radioMaxWatts)}
        max={max}
        step={1}
        value={powerSetting * radioMaxWatts}
        disabled={!connected}
        onChange={e => setPowerSetting(Number(e.target.value) / radioMaxWatts)}
        data-testid="tx-power-slider"
        className={cn("flex-1 min-w-0 h-2 accent-emerald-500 bg-app rounded-lg appearance-none cursor-pointer", !connected && "opacity-50 cursor-not-allowed")}
      />
      <span
        data-testid="tx-power-value"
        title="The radio's power setting, not a measurement"
        className={cn("w-14 text-right text-sm font-bold", watts > max ? "text-red-500" : "text-emerald-500")}
      >{watts} W</span>
    </label>
  );
}
