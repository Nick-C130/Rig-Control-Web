import { useEffect, useState, type RefObject } from "react";
import { cn } from "../utils";

const FLOOR_DB = -60;

/** Peak of one captured frame on a -60..0 dBFS scale, as 0..1. */
export function micLevel(pcm: Float32Array): number {
  let peak = 0;
  for (let i = 0; i < pcm.length; i++) peak = Math.max(peak, Math.abs(pcm[i]));
  if (peak <= 0) return 0;
  return Math.min(1, Math.max(0, 1 - (20 * Math.log10(peak)) / FLOOR_DB));
}

/**
 * Vertical microphone level bar on the right edge. `levelRef` is null while the microphone is not
 * being captured, which hides the bar. Polled here so 50 frames a second don't re-render the app.
 */
export default function MicLevelMeter({ levelRef, muted }: { levelRef: RefObject<number | null>; muted: boolean }) {
  const [level, setLevel] = useState<number | null>(null);
  useEffect(() => {
    let shown = 0;
    const id = setInterval(() => {
      const now = levelRef.current;
      // Instant rise, slow fall, so speech peaks can be read.
      shown = now === null ? 0 : Math.max(now, shown - 0.06);
      setLevel(now === null ? null : shown);
    }, 50);
    return () => clearInterval(id);
  }, [levelRef]);

  if (level === null) return null;
  const colour = muted ? "bg-gray-400" : level > 0.95 ? "bg-red-500" : level > 0.8 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div
      className="fixed right-1 top-1/2 -translate-y-1/2 z-30 pointer-events-none flex flex-col items-center gap-1"
      role="meter" aria-label="Microphone level" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(level * 100)}
    >
      <span className="text-[0.5rem] font-bold text-muted">MIC</span>
      <div className="relative h-40 w-2.5 overflow-hidden rounded border border-line bg-app">
        <div className={cn("absolute bottom-0 w-full", colour)} style={{ height: `${level * 100}%` }} />
      </div>
    </div>
  );
}
