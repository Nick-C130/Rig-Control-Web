import type { MouseEvent } from "react";
import { BANDS, PRIVILEGES, bandForFreq, occupiedRange, type LicenceClass, type SegmentUse } from "../../utils/bandPlan";

const USE_STYLE: Record<SegmentUse, { className: string; label: string }> = {
  cw: { className: "bg-blue-500/70", label: "CW" },
  data: { className: "bg-violet-500/70", label: "Data" },
  voice: { className: "bg-emerald-500/70", label: "Voice" },
  beacon: { className: "bg-red-500/70", label: "Beacons" },
};

interface Props {
  frequencyHz: number;
  mode: string;
  bandwidthHz: number;
  licence: LicenceClass;
  /** Tunes to the spot clicked on the bar; absent when the radio isn't connected. */
  onTune?: (hz: number) => void;
}

/** The current band: what your class may use (top strip), the band plan below it, and your signal. */
export default function BandBar({ frequencyHz, mode, bandwidthHz, licence, onTune }: Props) {
  const band = bandForFreq(frequencyHz) ?? BANDS.find(b => Math.abs(frequencyHz - b.from) < 50_000 || Math.abs(frequencyHz - b.to) < 50_000);
  if (!band) return null;
  const span = band.to - band.from;
  const pct = (hz: number) => `${Math.min(100, Math.max(0, ((hz - band.from) / span) * 100))}%`;
  const place = (from: number, to: number) => ({ left: pct(from), width: `calc(${pct(to)} - ${pct(from)})` });
  const [lo, hi] = occupiedRange(frequencyHz, mode || "USB", bandwidthHz);
  const marks = [{ hz: band.ft8, label: "FT8" }, { hz: band.ft4, label: "FT4" }].filter((m): m is { hz: number; label: string } => !!m.hz);

  const tune = (e: MouseEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!onTune || box.width <= 0) return;
    const at = band.from + ((e.clientX - box.left) / box.width) * span;
    onTune(Math.min(band.to, Math.max(band.from, Math.round(at / 1000) * 1000)));
  };

  return (
    <div className="space-y-1" data-testid="band-bar">
      <div className={onTune ? "space-y-1 cursor-pointer" : "space-y-1"} onClick={tune} data-testid="band-bar-tune">
      {licence !== "none" && (
        <div className="relative h-1.5 rounded bg-red-500/40" title="Green: your licence allows transmitting here">
          {PRIVILEGES[licence]
            .filter(([from, to]) => from < band.to && to > band.from)
            .map(([from, to]) => <div key={from} className="absolute inset-y-0 bg-emerald-500" style={place(from, to)} />)}
        </div>
      )}
      <div className="relative h-4">
        <div className="absolute inset-0 rounded overflow-hidden bg-ink/10">
          {band.segments.map(s => (
            <div
              key={s.from}
              className={`absolute inset-y-0 ${USE_STYLE[s.use].className}`}
              style={place(s.from, s.to)}
              title={`${USE_STYLE[s.use].label} ${s.from / 1000}-${s.to / 1000} kHz`}
            />
          ))}
        </div>
        {marks.map(m => (
          <div key={m.label} className="absolute inset-y-0 w-px bg-amber-300" style={{ left: pct(m.hz) }} title={`${m.label} ${m.hz / 1000} kHz`} />
        ))}
        <div
          className="absolute -inset-y-0.5 min-w-[3px] rounded-sm border border-ink bg-ink/50"
          style={place(lo, hi)}
          title="Your signal"
          data-testid="band-bar-signal"
        />
      </div>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 text-[0.625rem] text-muted">
        <span>{band.from / 1000}</span>
        <span className="flex flex-wrap gap-x-2">
          {Object.values(USE_STYLE).map(u => (
            <span key={u.label} className="flex items-center gap-1"><i className={`w-2 h-2 rounded-sm ${u.className}`} />{u.label}</span>
          ))}
          <span className="flex items-center gap-1"><i className="w-px h-2 bg-amber-400" />FT8/FT4</span>
        </span>
        <span>{band.to / 1000} kHz</span>
      </div>
    </div>
  );
}
