import { useState, type MouseEvent } from "react";
import { LEVELS, levelFor } from "../utils/forecast";

const W = 320, H = 130, LEFT = 30, BOTTOM = 14, TOP = 4;
const MIN = 0, MAX = 60; // dB in 1 Hz

const x = (i: number) => LEFT + (i / 23) * (W - LEFT - 4);
const y = (snr: number) => TOP + (1 - (Math.min(MAX, Math.max(MIN, snr)) - MIN) / (MAX - MIN)) * (H - TOP - BOTTOM);
const hourLabel = (t: number) => String(new Date(t).getHours()).padStart(2, "0");

/**
 * Pieces of the line, cut where it crosses a mode's threshold so that each has
 * one colour. Below the weakest mode nothing is drawn.
 */
export function segments(snr: number[]): Array<{ from: [number, number]; to: [number, number]; color: string }> {
  return snr.slice(1).flatMap((b, i) => {
    const a = snr[i];
    const cuts = LEVELS.map(l => (l.snr - a) / (b - a)).filter(f => f > 0 && f < 1);
    const stops = [0, ...cuts, 1].sort((p, q) => p - q);
    return stops.slice(1).flatMap((end, k) => {
      const start = stops[k];
      const level = levelFor(a + (b - a) * (start + end) / 2);
      return level ? [{ from: [i + start, a + (b - a) * start], to: [i + end, a + (b - a) * end], color: level.color }] : [];
    });
  });
}

interface Props {
  title: string;
  /** Start of each of the 24 hours. */
  times: number[];
  snr: number[];
  now: number;
  /** Hour the map is showing, 0-23. */
  selected: number;
  onSelect: (hour: number) => void;
}

export default function SignalGraph({ title, times, snr, now, selected, onSelect }: Props) {
  const [hover, setHover] = useState<number | null>(null);
  const hourAt = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width) return 0;
    const at = ((e.clientX - box.left) / box.width) * W;
    return Math.max(0, Math.min(23, Math.round(((at - LEFT) / (W - LEFT - 4)) * 23)));
  };
  const shown = hover ?? selected;
  const nowX = x(Math.max(0, Math.min(23, (now - times[0]) / 3_600_000)));

  return (
    <figure className="m-0">
      <figcaption className="font-bold text-ink text-center">{title}</figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="block w-full h-auto cursor-pointer" role="img" aria-label={title}
        data-testid="signal-graph" onMouseMove={e => setHover(hourAt(e))} onMouseLeave={() => setHover(null)}
        onClick={e => onSelect(hourAt(e))}>
        {LEVELS.map(l => (
          <g key={l.id}>
            <line x1={LEFT} x2={W - 4} y1={y(l.snr)} y2={y(l.snr)} className="stroke-line" strokeWidth={0.6} />
            <text x={LEFT - 3} y={y(l.snr) + 2.5} textAnchor="end" fontSize={7} className="fill-muted">{l.name}</text>
          </g>
        ))}
        {times.map((t, i) => new Date(t).getHours() % 4 === 0 && (
          <g key={t}>
            <line x1={x(i)} x2={x(i)} y1={TOP} y2={H - BOTTOM} className="stroke-line" strokeWidth={0.6} />
            <text x={x(i)} y={H - 4} textAnchor="middle" fontSize={7} className="fill-muted">{hourLabel(t)}</text>
          </g>
        ))}
        <line x1={x(shown)} x2={x(shown)} y1={TOP} y2={H - BOTTOM} className="stroke-muted" strokeWidth={0.8} strokeDasharray="2" />
        <line x1={nowX} x2={nowX} y1={TOP} y2={H - BOTTOM} stroke="#dc2626" strokeWidth={0.8}>
          <title>Now</title>
        </line>
        {segments(snr).map((s, i) => (
          <line key={i} data-segment x1={x(s.from[0])} y1={y(s.from[1])} x2={x(s.to[0])} y2={y(s.to[1])}
            stroke={s.color} strokeWidth={2.5} strokeLinecap="round" />
        ))}
      </svg>
      <p className="text-muted text-center" data-testid="signal-readout">
        {hourLabel(times[shown])}:00: {levelFor(snr[shown]) ? `good enough for ${levelFor(snr[shown])!.name}` : "too weak for any mode"}
      </p>
    </figure>
  );
}
