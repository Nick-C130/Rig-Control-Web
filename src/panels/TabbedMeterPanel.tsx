import React, { useRef, useState } from "react";
import { cn } from "../utils";
import type { RigStatus } from "../types";

export type MeterTab = "signal" | "swr" | "alc" | "vdd";

function signalLabel(smeter: number): string {
  return smeter > 0 ? `S9+${smeter}dB` : `S${Math.round((smeter + 54) / 6)}`;
}

/** Every meter at once as horizontal bars. TX meters read empty while receiving. */
export function MeterBars({ status, hidden = [] }: { status: RigStatus; hidden?: string[] }) {
  const tx = status.ptt;
  const smeter = status.smeter ?? -54;
  const power = tx ? status.powerMeter ?? 0 : 0;
  const swr = tx ? status.swr ?? 1 : 1;
  const alc = tx ? status.alc ?? 0 : 0;
  const vdd = status.vdd;
  const rows = [
    { id: "signal", label: "SIG", frac: (smeter + 54) / 114, value: signalLabel(smeter), color: "bg-emerald-500" },
    { id: "power", label: "PWR", frac: power, value: `${Math.round(power * (status.maxWatts ?? 100))}W`, color: "bg-red-500" },
    { id: "swr", label: "SWR", frac: (swr - 1) / 3, value: swr.toFixed(2), color: swr > 3 ? "bg-red-500" : "bg-amber-500" },
    { id: "alc", label: "ALC", frac: alc, value: alc.toFixed(2), color: "bg-blue-500" },
    { id: "vdd", label: "VDD", frac: ((vdd ?? 11) - 11) / 5, value: vdd === undefined ? "—" : `${vdd.toFixed(1)}V`, color: "bg-emerald-500" },
  ].filter((r) => !hidden.includes(r.id));
  return (
    <div className="flex flex-col gap-1.5" data-testid="meter-bars">
      {rows.map((r) => (
        <div key={r.id} className="flex items-center gap-2 text-[0.625rem] font-mono font-bold">
          <span className="w-7 text-muted">{r.label}</span>
          <div className="flex-1 h-3 rounded bg-ink/10 overflow-hidden">
            <div
              data-testid={`meter-bar-${r.id}`}
              className={cn("h-full", r.color)}
              style={{ width: `${Math.round(Math.min(1, Math.max(0, r.frac)) * 100)}%` }}
            />
          </div>
          <span className="w-16 text-right text-ink">{r.value}</span>
        </div>
      ))}
    </div>
  );
}

export function MeterStyleButton({ bars, onToggle }: { bars: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={(e) => { e.stopPropagation(); onToggle(); }}
      data-testid="meter-style-toggle"
      title={bars ? "Show line graphs" : "Show all meters as bar graphs"}
      className="px-2 py-1 rounded text-[0.625rem] font-bold uppercase border border-line text-muted hover:bg-ink/5"
    >
      {bars ? "Lines" : "Bars"}
    </button>
  );
}

export interface TabbedMeterHeaderContentProps {
  bars: boolean;
  onToggleBars: () => void;
  isCollapsed: boolean;
  status: RigStatus;
  hiddenMeters?: string[];
  meterTab: "signal" | "swr" | "alc";
  setMeterTab: React.Dispatch<React.SetStateAction<"signal" | "swr" | "alc">>;
}

export function TabbedMeterHeaderContent({
  isCollapsed,
  status,
  meterTab,
  setMeterTab,
  bars,
  onToggleBars,
  hiddenMeters = [],
}: TabbedMeterHeaderContentProps) {
  const has = (id: string) => !hiddenMeters.includes(id);
  const shownTab = has(meterTab) ? meterTab : "signal";
  return (
    <div className="flex items-center justify-between w-full pr-2">
      {isCollapsed ? (
        <div className="flex items-center gap-2">
          <span
            className={cn(
              "text-sm font-mono font-bold",
              status.ptt ? "text-red-500" : "text-emerald-500"
            )}
          >
            {status.ptt && has("power")
              ? `${Math.round((status.powerMeter ?? 0) * (status.maxWatts ?? 100))}W`
              : (status.smeter ?? -54) > 0
              ? `S9+${status.smeter}dB`
              : `S${Math.round(((status.smeter ?? -54) + 54) / 6)}`}
          </span>
          {has("swr") && (<>
            <span className="text-line-strong">·</span>
            <span
              className={cn(
                "text-sm font-mono font-bold",
                (status.swr ?? 1) > 3 ? "text-red-500" : "text-amber-500"
              )}
            >
              {(status.swr ?? 1).toFixed(2)}
            </span>
          </>)}
          {has("alc") && (<>
            <span className="text-line-strong">·</span>
            <span className="text-sm font-mono font-bold text-blue-400">
              {(status.alc ?? 0).toFixed(2)}
            </span>
          </>)}
        </div>
      ) : (
        <div className="flex gap-2">
          <MeterStyleButton bars={bars} onToggle={onToggleBars} />
          {!bars && (["signal", "swr", "alc"] as const).filter((m) => m === "signal" || has(m)).map((m) => (
            <button
              key={m}
              onClick={() => setMeterTab(m)}
              className={cn(
                "px-4 py-2 rounded-lg text-xs font-bold uppercase transition-all",
                shownTab === m
                  ? m === "swr" && (status.swr ?? 1) > 3
                    ? "bg-red-500 text-white"
                    : "bg-emerald-500 text-white"
                  : m === "swr" && (status.swr ?? 1) > 3
                  ? "text-red-500 bg-red-500/10"
                  : "text-muted hover:bg-ink/5"
              )}
            >
              {m === "signal" ? (has("power") ? "SIG/PWR" : "SIG") : m.toUpperCase()}
            </button>
          ))}
        </div>
      )}
      {!isCollapsed && !bars && (
        <div className="flex flex-col items-end">
          {shownTab === "signal" && (
            <span
              className={cn(
                "text-lg font-mono font-bold",
                status.ptt ? "text-red-500" : "text-emerald-500"
              )}
            >
              {status.ptt && has("power")
                ? `${Math.round((status.powerMeter ?? 0) * (status.maxWatts ?? 100))}W`
                : (status.smeter ?? -54) > 0
                ? `S9+${status.smeter}dB`
                : `S${Math.round(((status.smeter ?? -54) + 54) / 6)}`}
            </span>
          )}
          {shownTab === "swr" && (
            <span
              className={cn(
                "text-lg font-mono font-bold",
                (status.swr ?? 1) > 3 ? "text-red-500" : "text-amber-500"
              )}
            >
              {(status.swr ?? 1).toFixed(2)}
            </span>
          )}
          {shownTab === "alc" && (
            <span className="text-lg font-mono font-bold text-blue-500">
              {(status.alc ?? 0).toFixed(5)}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

interface ChartLineSpec {
  key: "smeterGraph" | "powerMeter" | "swrGraph" | "vdd" | "alc";
  domain: [number, number];
  color: string;
}

interface TooltipLine {
  label: string;
  value: string;
}

function formatTooltipLines(meterTab: MeterTab, point: any, maxWatts: number): TooltipLine[] {
  if (meterTab === "signal") {
    const rawSmeter = point.smeter ?? -54;
    return [
      {
        label: "SIGNAL",
        value: rawSmeter > 0 ? `S9+${rawSmeter}dB` : `S${Math.round((rawSmeter + 54) / 6)}`,
      },
      { label: "POWER", value: `${Math.round((point.powerMeter ?? 0) * maxWatts)}W` },
    ];
  }
  if (meterTab === "swr") {
    return [{ label: "SWR", value: (point.swr ?? 1).toFixed(2) }];
  }
  if (meterTab === "vdd") {
    return [{ label: "VDD", value: point.vdd === undefined ? "—" : `${point.vdd.toFixed(1)}V` }];
  }
  return [{ label: "ALC", value: (point.alc ?? 0).toFixed(5) }];
}

// Dependency-free replacement for the recharts <LineChart> this panel used to render.
// Recharts v3 pulls in a full Redux Toolkit state-management stack plus the entire
// d3 scale/shape/time/color/array set (~870 kB pre-minification, see issue #109) just to
// draw 1-2 sparkline traces with a hover tooltip and no animation — this SVG hand-rolls
// that same behavior with zero extra dependencies.
const VIEWBOX_W = 400;
const VIEWBOX_H = 100;

export function MeterHistoryChart({
  status,
  history,
  meterTab,
  dense = false,
  hidden = [],
}: {
  hidden?: string[];
  status: RigStatus;
  history: any[];
  meterTab: MeterTab;
  dense?: boolean;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hoverFrac, setHoverFrac] = useState<number | null>(null);

  let lines: ChartLineSpec[];
  let tickDomain: [number, number] = [0, 1];
  let ticks: number[] = [];
  const shownTab = hidden.includes(meterTab) ? "signal" : meterTab;

  switch (shownTab) {
    case "signal":
      lines = [
        { key: "smeterGraph", domain: [-54, 0], color: "#10b981" },
        { key: "powerMeter", domain: [0, 1], color: "#ef4444" },
      ];
      if (hidden.includes("power")) lines.pop();
      break;
    case "swr":
      tickDomain = [1, 4];
      ticks = [1, 2, 3, 4];
      lines = [
        { key: "swrGraph", domain: tickDomain, color: (status.swr ?? 1) > 3 ? "#ef4444" : "#f59e0b" },
      ];
      break;
    case "vdd":
      tickDomain = [11, 16];
      ticks = [11, 12, 13, 14, 15, 16];
      lines = [{ key: "vdd", domain: tickDomain, color: "#10b981" }];
      break;
    case "alc":
    default:
      lines = [{ key: "alc", domain: [0, 1], color: "#3b82f6" }];
      break;
  }

  const showTicks = dense && (shownTab === "swr" || shownTab === "vdd");
  const leftPad = showTicks ? 26 : 6;
  const rightPad = 6;
  const topPad = 8;
  const bottomPad = 8;
  const plotW = VIEWBOX_W - leftPad - rightPad;
  const plotH = VIEWBOX_H - topPad - bottomPad;
  const n = history.length;

  const xAt = (i: number) => (n <= 1 ? leftPad : leftPad + (i / (n - 1)) * plotW);
  const yAt = (val: number, domain: [number, number]) => {
    const [lo, hi] = domain;
    const clamped = Math.min(hi, Math.max(lo, val));
    const t = hi === lo ? 0 : (clamped - lo) / (hi - lo);
    return topPad + (1 - t) * plotH;
  };

  const buildPath = (line: ChartLineSpec) => {
    if (n === 0) return "";
    return history
      .map((pt, i) => {
        const raw = pt[line.key];
        const y = yAt(typeof raw === "number" ? raw : line.domain[0], line.domain);
        return `${i === 0 ? "M" : "L"}${xAt(i).toFixed(2)},${y.toFixed(2)}`;
      })
      .join(" ");
  };

  const gridLineYs = showTicks
    ? ticks.map((t) => yAt(t, tickDomain))
    : [0, 0.25, 0.5, 0.75, 1].map((f) => topPad + f * plotH);

  const hoverIndex =
    hoverFrac !== null && n > 0
      ? Math.min(
          n - 1,
          Math.max(0, Math.round(((hoverFrac * VIEWBOX_W - leftPad) / plotW) * (n - 1)))
        )
      : null;
  const hoverPoint = hoverIndex !== null ? history[hoverIndex] : null;
  const tooltipLines = hoverPoint ? formatTooltipLines(shownTab, hoverPoint, status.maxWatts ?? 100)
    .filter((l) => !(l.label === "POWER" && hidden.includes("power"))) : null;

  const handleMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (n === 0 || !containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width === 0) return;
    setHoverFrac(Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width)));
  };

  const strokeWidth = dense ? 1.5 : 2;
  const tickFontSize = dense ? 9 : 11;
  const tooltipFontSize = dense ? "0.5rem" : "0.75rem";

  return (
    <div
      ref={containerRef}
      className="relative w-full h-full"
      onMouseMove={handleMove}
      onMouseLeave={() => setHoverFrac(null)}
    >
      <svg
        viewBox={`0 0 ${VIEWBOX_W} ${VIEWBOX_H}`}
        preserveAspectRatio="none"
        width="100%"
        height="100%"
      >
        {gridLineYs.map((y, i) => (
          <line
            key={i}
            x1={leftPad}
            x2={VIEWBOX_W - rightPad}
            y1={y}
            y2={y}
            className="stroke-line"
            strokeOpacity={0.3}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        ))}
        {showTicks &&
          ticks.map((t, i) => (
            <text
              key={i}
              x={leftPad - 4}
              y={yAt(t, tickDomain)}
              textAnchor="end"
              dominantBaseline="middle"
              fontSize={tickFontSize}
              className="fill-faint"
            >
              {t}
            </text>
          ))}
        {hoverPoint && (
          <line
            x1={xAt(hoverIndex!)}
            x2={xAt(hoverIndex!)}
            y1={topPad}
            y2={VIEWBOX_H - bottomPad}
            className="stroke-faint"
            strokeOpacity={0.5}
            vectorEffect="non-scaling-stroke"
          />
        )}
        {lines.map((line) => (
          <path
            key={line.key}
            d={buildPath(line)}
            fill="none"
            stroke={line.color}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {tooltipLines && (
        <div
          className="absolute top-1 px-1.5 py-1 rounded bg-panel border border-line pointer-events-none whitespace-nowrap"
          style={{
            left: `${Math.min(85, Math.max(2, hoverFrac! * 100))}%`,
            fontSize: tooltipFontSize,
          }}
        >
          {tooltipLines.map((l) => (
            <div key={l.label} className="text-muted font-mono">
              <span className="text-faint-2">{l.label}</span>{" "}
              <span className="text-ink font-bold">{l.value}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export interface TabbedMeterPanelProps {
  status: RigStatus;
  history: any[];
  meterTab: MeterTab;
  dense?: boolean;
  bars?: boolean;
  hiddenMeters?: string[];
}

export default function TabbedMeterPanel({
  status,
  history,
  meterTab,
  dense = false,
  bars = false,
  hiddenMeters,
}: TabbedMeterPanelProps) {
  if (bars) return <MeterBars status={status} hidden={hiddenMeters} />;
  return (
    <div className="h-40">
      <MeterHistoryChart status={status} history={history} meterTab={meterTab} dense={dense} hidden={hiddenMeters} />
    </div>
  );
}
