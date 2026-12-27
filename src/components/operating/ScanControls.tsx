import { useContext, useEffect, useState } from "react";
import { scanRange } from "../../utils/bandPlan";
import { OperatingContext } from "./OperatingContext";

const chip = "px-2 py-1 rounded border text-xs font-bold disabled:opacity-40";
/** S-meter thresholds, in dB relative to S9. */
const LEVELS = [
  { db: -48, label: "S1" }, { db: -36, label: "S3" }, { db: -24, label: "S5" },
  { db: -12, label: "S7" }, { db: 0, label: "S9" },
];
const ENDED: Record<string, string> = {
  signal: "Stopped on a signal",
  tx: "Scan stopped: transmitting",
  dial: "Scan stopped: the dial was moved",
  error: "Scan stopped: the radio did not answer",
};

/** Scans the band-plan section around the current frequency until a signal is heard. */
export default function ScanControls() {
  const ctx = useContext(OperatingContext);
  const [state, setState] = useState<{ direction: 1 | -1 | null; ended: string | null }>({ direction: null, ended: null });
  const socket = ctx?.socket;

  useEffect(() => {
    if (!socket) return;
    socket.on("scan:state", setState);
    socket.emit("scan:get");
    return () => { socket.off("scan:state", setState); };
  }, [socket]);

  if (!ctx) return null;
  const { connected, frequencyHz, mode, scanLevel, setScanLevel } = ctx;
  const range = scanRange(frequencyHz, mode);
  const scanning = connected && state.direction !== null;

  const start = (direction: 1 | -1) => {
    if (range) socket?.emit("scan:start", { from: range.from, to: range.to, step: range.step, direction, threshold: scanLevel });
  };

  return (
    <div className="flex flex-wrap items-center gap-1 text-xs" data-testid="scan-controls">
      {scanning ? (
        <button type="button" onClick={() => socket?.emit("scan:stop")} data-testid="scan-stop" className={`${chip} bg-amber-500 border-amber-500 text-white`}>
          Stop scan
        </button>
      ) : (
        <>
          <button type="button" disabled={!connected || !range} onClick={() => start(-1)} data-testid="scan-down" className={`${chip} bg-app border-line hover:border-emerald-500/50`}>◀ Scan</button>
          <button type="button" disabled={!connected || !range} onClick={() => start(1)} data-testid="scan-up" className={`${chip} bg-app border-line hover:border-emerald-500/50`}>Scan ▶</button>
        </>
      )}
      <label className="flex items-center gap-1 text-muted">
        Stop at
        <select value={scanLevel} disabled={scanning} onChange={e => setScanLevel(Number(e.target.value))} data-testid="scan-level" className="bg-app border border-line rounded px-1 py-1 text-ink">
          {LEVELS.map(l => <option key={l.db} value={l.db}>{l.label}</option>)}
        </select>
      </label>
      <span className="text-muted" data-testid="scan-status" role="status">
        {scanning
          ? `Scanning ${state.direction === 1 ? "up" : "down"}${range ? `, ${range.label}` : ""}`
          : (state.ended && ENDED[state.ended]) || (range ? range.label : "No band-plan section here")}
      </span>
    </div>
  );
}
