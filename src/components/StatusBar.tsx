import { useEffect, useState } from "react";
import { cn } from "../utils";
import type { StationLog } from "../hooks/useStationLog";

export type RadioState = "connected" | "off" | "connecting" | "disconnected";

const STATE: Record<RadioState, { label: string; dot: string }> = {
  connected: { label: "Radio connected", dot: "bg-emerald-500" },
  off: { label: "Radio off", dot: "bg-red-500" },
  connecting: { label: "Connecting", dot: "bg-amber-500 animate-pulse" },
  disconnected: { label: "No radio", dot: "bg-red-500" },
};

interface Props {
  radio: RadioState;
  transmitting: boolean;
  log: StationLog | null;
  onSetPark: (park: string) => void;
}

function UtcClock() {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);
  return <span data-testid="status-utc" className="tabular-nums">{now.toISOString().slice(11, 19)} UTC</span>;
}

/** Connection, UTC time, park, QSO count and TX state, in the middle of the header. */
export default function StatusBar({ radio, transmitting, log, onSetPark }: Props) {
  const item = "px-2 py-0.5 rounded border border-line bg-app whitespace-nowrap";
  const editPark = () => {
    const next = window.prompt("Park reference (for example AU-0001). Leave empty to clear.", log?.park ?? "");
    if (next !== null) onSetPark(next.trim().toUpperCase());
  };
  return (
    <div data-testid="status-bar" className="flex flex-wrap items-center justify-center gap-1 text-[0.625rem] sm:text-xs font-bold">
      <span className={cn(item, "flex items-center gap-1.5")} data-testid="status-radio">
        <i className={cn("w-2 h-2 rounded-full", STATE[radio].dot)} />{STATE[radio].label}
      </span>
      <span className={item}><UtcClock /></span>
      {log && (
        <>
          <button type="button" onClick={editPark} className={cn(item, "hover:border-emerald-500/50")} data-testid="status-park">
            {log.park || "Set park"}
          </button>
          <span className={cn(item, log.park && log.qsoCount >= 10 && "text-emerald-500")} data-testid="status-qsos" title="10 QSOs in one UTC day make an activation">
            {log.qsoCount} QSO{log.qsoCount === 1 ? "" : "s"}
          </span>
        </>
      )}
      <span className={cn(item, transmitting ? "bg-red-500 border-red-500 text-white animate-pulse" : "text-muted")} data-testid="status-tx">
        {transmitting ? "TX" : "RX"}
      </span>
    </div>
  );
}
