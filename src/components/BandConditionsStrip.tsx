import { cn } from "../utils";
import { PROPAGATION_BANDS, bandCondition, type Condition } from "../utils/propagation";
import type { SolarData } from "../types/solar";

const STYLE: Record<Condition, string> = {
  Good: "bg-emerald-500/20 border-emerald-500/50 text-emerald-400",
  Fair: "bg-amber-500/20 border-amber-500/50 text-amber-400",
  Poor: "bg-red-500/20 border-red-500/50 text-red-400",
};

interface Props {
  solarData: SolarData | null;
  /** Daylight at the station, or null when its location is unknown (shows both). */
  isDay: boolean | null;
}

/** One cell per HF band, rated from the hamqsl solar data. */
export default function BandConditionsStrip({ solarData, isDay }: Props) {
  const rows = isDay === null
    ? [{ label: "Day", day: true }, { label: "Night", day: false }]
    : [{ label: isDay ? "Day" : "Night", day: isDay }];

  if (!solarData) {
    return <div className="text-muted text-center py-1">Loading band conditions…</div>;
  }

  return (
    <div className="space-y-0.5" data-testid="band-conditions">
      {rows.map(row => (
        <div key={row.label} className="flex items-stretch gap-0.5">
          <span className="w-8 shrink-0 self-center text-muted">{row.label}</span>
          {PROPAGATION_BANDS.map(band => {
            const cond = bandCondition(solarData, band, row.day);
            return (
              <div
                key={band}
                title={`${band} ${row.label.toLowerCase()}: ${cond ?? "no rating from hamqsl.com"}`}
                className={cn(
                  "flex-1 min-w-0 rounded border text-center leading-tight py-0.5",
                  cond ? STYLE[cond] : "border-line text-faint",
                )}
              >
                <div className="font-bold">{band.replace("m", "")}</div>
                <div className="text-[0.5rem]">{cond ?? "–"}</div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}
