import { useEffect, useMemo, useState } from "react";
import CoverageMap from "./CoverageMap";
import SignalGraph from "./SignalGraph";
import { cn } from "../utils";
import { distanceKm, gridToLatLon, normalizeGrid, type LatLon } from "../utils/propagation";
import {
  DESTINATIONS, FORECAST_BANDS, MODES, NOISE, averageSfi, forecast24h, loadSfi, rememberSfi, ssnFromSfi,
  type ForecastHour, type ForecastMode, type ForecastNoise,
} from "../utils/forecast";
import type { SolarData } from "../types/solar";

interface Settings {
  open: boolean;
  to: string; // a DESTINATIONS id or "grid"
  grid: string;
  mode: ForecastMode;
  noise: ForecastNoise;
  power: string;
  sfi: string; // typed in; empty uses today's reading, or the average of those kept
  band: string;
  zoom: number;
}

const KEY = "forecast-settings";
const DEFAULTS: Settings = { open: false, to: "sydney", grid: "", mode: "ssb", noise: "rural", power: "", sfi: "", band: "20m", zoom: 2 };

function loadSettings(): Settings {
  try {
    const saved = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    if (!(saved.mode in MODES)) saved.mode = DEFAULTS.mode;
    if (!(saved.noise in NOISE)) saved.noise = DEFAULTS.noise;
    if (!FORECAST_BANDS.some(b => b[0] === saved.band)) saved.band = DEFAULTS.band;
    return saved;
  } catch {
    return DEFAULTS;
  }
}

function cellClass(r: number): string {
  if (r >= 0.6) return "bg-emerald-500";
  if (r >= 0.3) return "bg-amber-500";
  if (r >= 0.1) return "bg-amber-500/35";
  return "bg-panel-2";
}

const percent = (r: number) => `${Math.round(r * 100)}%`;
const hourLabel = (t: number) => String(new Date(t).getHours()).padStart(2, "0");

interface Props {
  home: LatLon | null;
  solarData: SolarData | null;
  /** The logbook's transmit power in watts, if set. */
  stationPower?: string;
  now: number;
}

export default function BandForecast({ home, solarData, stationPower, now }: Props) {
  const [settings, setSettings] = useState(loadSettings);
  const [readings, setReadings] = useState(loadSfi);
  const [hours, setHours] = useState<ForecastHour[] | null>(null);
  const [error, setError] = useState("");
  // Hours after this one that the map shows.
  const [offset, setOffset] = useState(0);

  const change = (next: Partial<Settings>) => setSettings(s => {
    const merged = { ...s, ...next };
    localStorage.setItem(KEY, JSON.stringify(merged));
    return merged;
  });

  useEffect(() => {
    if (solarData) setReadings(rememberSfi(solarData.solarflux, solarData.fetchedAt));
  }, [solarData]);

  const destination = DESTINATIONS.find(d => d[0] === settings.to);
  const grid = settings.to === "grid" ? normalizeGrid(settings.grid) : destination?.[2] ?? null;
  const typedSfi = Number(settings.sfi);
  // Today's reading when there is one; offline, the average of what was kept.
  const today = solarData && solarData.solarflux > 0 && now - solarData.fetchedAt < 86_400_000 ? solarData.solarflux : null;
  const autoSfi = today ?? averageSfi(readings);
  const sfi = typedSfi >= 60 && typedSfi <= 400 ? typedSfi : autoSfi;
  const power = Number(settings.power || stationPower) || 20;
  const start = Math.floor(now / 3_600_000) * 3_600_000;

  const target = useMemo(() => (grid ? gridToLatLon(grid) : null), [grid]);

  // Only worked out while the chart is open, once an hour or when a setting changes.
  useEffect(() => {
    setHours(null);
    setError("");
    if (!settings.open || !home || !target || sfi === null) return;
    let stale = false;
    forecast24h({
      from: home, to: target, ssn: ssnFromSfi(sfi), powerWatts: power,
      mode: settings.mode, noise: settings.noise, start,
    }).then(
      result => { if (!stale) setHours(result); },
      e => { if (!stale) setError(e instanceof Error ? e.message : String(e)); },
    );
    return () => { stale = true; };
  }, [settings.open, settings.mode, settings.noise, home, target, sfi, power, start]);

  const best = hours && FORECAST_BANDS
    .map(([band], i) => ({ band, r: hours[0].reliability[i] }))
    .sort((a, b) => b.r - a.r)[0];
  const newest = readings.at(-1);
  const age = newest ? Math.floor((now - Date.parse(`${newest.day}T12:00:00Z`)) / 86_400_000) : null;
  const storm = solarData && solarData.kindex >= 5 && now - solarData.fetchedAt < 3 * 3_600_000;
  const band = FORECAST_BANDS.findIndex(b => b[0] === settings.band);
  const to = destination?.[1] ?? grid;
  const field = "bg-panel-2 border border-line rounded px-1 py-0.5 text-ink";

  return (
    <div className="border-t border-line pt-1.5">
      <button type="button" aria-expanded={settings.open} onClick={() => change({ open: !settings.open })}
        className="font-bold uppercase text-muted hover:text-ink">
        {settings.open ? "▾" : "▸"} Forecast map and next 24 hours
      </button>
      {settings.open && (
        <div className="space-y-1 pt-1" data-testid="band-forecast">
          <div className="flex flex-wrap items-center gap-1.5">
            <select aria-label="Forecast to" className={field} value={settings.to} onChange={e => change({ to: e.target.value })}>
              {DESTINATIONS.map(([id, name]) => <option key={id} value={id}>To {name}</option>)}
              <option value="grid">To a grid square…</option>
            </select>
            {settings.to === "grid" && (
              <input aria-label="Destination grid" className={cn(field, "w-20 uppercase")} maxLength={6}
                value={settings.grid} onChange={e => change({ grid: e.target.value })} />
            )}
            <select aria-label="Forecast mode" className={field} value={settings.mode}
              onChange={e => change({ mode: e.target.value as ForecastMode })}>
              {Object.entries(MODES).map(([id, [name]]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <select aria-label="Noise" className={field} value={settings.noise}
              onChange={e => change({ noise: e.target.value as ForecastNoise })}>
              {Object.entries(NOISE).map(([id, [name]]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <label className="flex items-center gap-1 text-muted">
              Power
              <input aria-label="Power in watts" inputMode="numeric" className={cn(field, "w-10")}
                value={settings.power} placeholder={String(Number(stationPower) || 20)}
                onChange={e => change({ power: e.target.value })} />
              W
            </label>
            <label className="flex items-center gap-1 text-muted">
              Solar flux
              <input aria-label="Solar flux" inputMode="numeric" className={cn(field, "w-12")} value={settings.sfi}
                placeholder={String(Math.round(autoSfi ?? 0) || "")}
                onChange={e => change({ sfi: e.target.value })} />
            </label>
          </div>

          {home && (
            <>
              <div className="flex flex-wrap gap-0.5" role="group" aria-label="Forecast band">
                {FORECAST_BANDS.map(([name]) => (
                  <button key={name} type="button" aria-pressed={name === settings.band} onClick={() => change({ band: name })}
                    className={cn("px-1.5 py-0.5 rounded border", name === settings.band ? "bg-sky-600 border-sky-600 text-white font-bold" : "border-line text-muted hover:text-ink")}>
                    {name}
                  </button>
                ))}
              </div>
              <CoverageMap home={home} target={target} band={band} time={start + offset * 3_600_000}
                ssn={sfi === null ? null : ssnFromSfi(sfi)} powerWatts={power} noise={settings.noise}
                zoom={settings.zoom} onZoom={zoom => change({ zoom })}
                onPick={picked => change({ to: "grid", grid: picked })} />
              <label className="flex items-center gap-1.5 text-muted">
                Map time
                <input type="range" aria-label="Map time" min={0} max={23} value={offset} className="flex-1"
                  onChange={e => setOffset(Number(e.target.value))} />
                <span className="w-16 text-ink">{offset === 0 ? "Now" : `${hourLabel(start + offset * 3_600_000)}:00`}</span>
              </label>
            </>
          )}

          {!home ? (
            <p className="text-muted">Set your grid square above to get a forecast.</p>
          ) : sfi === null ? (
            <p className="text-muted">
              No solar flux yet. Connect to the internet once, or type today's figure in the Solar flux box.
            </p>
          ) : !target ? (
            <p className="text-muted">Enter a 4 or 6 character grid square, for example PM95.</p>
          ) : error ? (
            <p className="text-red-400">Forecast failed: {error}</p>
          ) : !hours ? (
            <p className="text-muted">Working it out…</p>
          ) : (
            <>
              {storm && <p className="text-red-400">Geomagnetic storm now (K {solarData.kindex}): expect worse than shown.</p>}
              <SignalGraph title={`${settings.band} to ${to}`} times={hours.map(h => h.time)}
                snr={hours.map(h => h.snr[band])} now={now} selected={offset} onSelect={setOffset} />
              <p className="text-ink">
                {Math.round(distanceKm(home, target))} km.{" "}
                {best && best.r >= 0.1 ? `Best this hour: ${best.band} (${percent(best.r)}).` : "No band looks likely this hour."}
              </p>
              <table className="w-full table-fixed border-separate border-spacing-px" data-testid="forecast-grid">
                <thead>
                  <tr className="text-faint">
                    <th className="w-7" />
                    {hours.map((h, i) => (
                      <th key={h.time} className="p-0 font-normal text-left overflow-visible whitespace-nowrap">
                        {i % 4 === 0 ? hourLabel(h.time) : ""}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[...FORECAST_BANDS.keys()].reverse().map(i => (
                    <tr key={FORECAST_BANDS[i][0]}>
                      <th className="p-0 pr-1 text-right font-normal text-muted">{FORECAST_BANDS[i][0]}</th>
                      {hours.map(h => (
                        <td key={h.time} className={cn("h-3 p-0 rounded-sm", cellClass(h.reliability[i]))}
                          title={`${FORECAST_BANDS[i][0]} at ${hourLabel(h.time)}:00: ${percent(h.reliability[i])}`} />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-muted">
                Green 60% or more of days, orange 30–60%, faint 10–30%. Your local time.
              </p>
            </>
          )}
          <p className="text-[0.55rem] text-faint-2">
            VOACAP model for this month and the solar flux above. The map and graph show the signal reached on at
            least half of days; storms, sporadic E and local noise are not in it. Assumes a dipole-like antenna at
            both ends; for a weaker one, enter less power (a quarter of it is 6 dB down).
            {settings.sfi === "" && today !== null && ` Solar flux ${Math.round(today)}, today's.`}
            {settings.sfi === "" && today === null && age !== null && ` Offline: solar flux averaged over ${readings.length} day${readings.length === 1 ? "" : "s"}, latest ${age <= 0 ? "today" : `${age} days old`}.`}
          </p>
        </div>
      )}
    </div>
  );
}
