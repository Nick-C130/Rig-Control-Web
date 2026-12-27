import { useEffect, useState, type MouseEvent } from "react";
import { WORLD_LAND_PATH } from "../assets/worldLand";
import { DESTINATIONS, FORECAST_BANDS, LEVELS, loadMonth, type ForecastNoise } from "../utils/forecast";
import { coverage, type CoverageArea, type View } from "../utils/coverage";
import { gridToLatLon, greatCirclePath, latLonToGrid, mapX, type LatLon } from "../utils/propagation";

/** Degrees of longitude across at each zoom; null is the whole world. */
const ZOOMS = [360, 180, 90, 45];

function viewFor(zoom: number, home: LatLon, centerLon: number): View {
  const w = ZOOMS[zoom], h = w / 2;
  const x = mapX(home.lon, centerLon) - w / 2;
  const y = Math.max(0, Math.min(180 - h, 90 - home.lat - h / 2));
  return { x, y, w, h };
}

interface Props {
  home: LatLon;
  target: LatLon | null;
  band: number; // index into FORECAST_BANDS
  time: number;
  /** Null until a solar flux is known: the map then shows no areas. */
  ssn: number | null;
  powerWatts: number;
  noise: ForecastNoise;
  zoom: number;
  onZoom: (zoom: number) => void;
  onPick: (grid: string) => void;
}

export default function CoverageMap({ home, target, band, time, ssn, powerWatts, noise, zoom, onZoom, onPick }: Props) {
  const [areas, setAreas] = useState<CoverageArea[] | null>(null);
  const [error, setError] = useState("");
  const level = Math.max(0, Math.min(ZOOMS.length - 1, zoom));
  const centerLon = home.lon;
  const view = viewFor(level, home, centerLon);

  useEffect(() => {
    setAreas(null);
    setError("");
    if (ssn === null) return;
    let stale = false;
    loadMonth(new Date(time).getUTCMonth() + 1)
      .then(data => coverage({
        from: home, ssn, powerWatts, noise, time, view: viewFor(level, home, home.lon),
        centerLon: home.lon, freq: FORECAST_BANDS[band][1],
      }, data, () => stale))
      .then(
        result => { if (result && !stale) setAreas(result); },
        e => { if (!stale) setError(e instanceof Error ? e.message : String(e)); },
      );
    return () => { stale = true; };
  }, [home, band, time, ssn, powerWatts, noise, level]);

  const pick = (e: MouseEvent<SVGSVGElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const x = view.x + ((e.clientX - box.left) / box.width) * view.w;
    const y = view.y + ((e.clientY - box.top) / box.height) * view.h;
    const lon = ((((x - 180 + centerLon + 180) % 360) + 360) % 360) - 180;
    onPick(latLonToGrid({ lat: 90 - y, lon }));
  };

  const unit = view.w / 360; // keeps marks the same size on screen at every zoom
  const places = level === 0 ? [] : DESTINATIONS.map(([id, name, grid]) => ({ id, name, ...gridToLatLon(grid)! }));
  const button = "w-5 h-5 rounded border border-line bg-panel text-ink font-bold disabled:opacity-40";

  return (
    <div className="relative">
      <svg viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} onClick={pick} role="img"
        aria-label="Forecast coverage map. Click a place to graph the path to it." data-testid="coverage-map"
        className="block w-full h-auto rounded border border-line bg-panel-2 cursor-crosshair">
        {/* Copies of the land so the map can be centred on the station's longitude. */}
        {[-360, 0, 360].map(offset => (
          <path key={offset} d={WORLD_LAND_PATH} fillRule="evenodd" className="fill-ink/15"
            transform={`translate(${offset - (((centerLon % 360) + 360) % 360)} 0)`} />
        ))}
        {/* Faded as one layer, stronger areas covering weaker ones, so the colours don't mix. */}
        <g opacity={0.45}>
          {areas?.map(a => (
            <path key={a.id} data-level={a.id} d={a.path} fill={a.color} fillRule="evenodd" />
          ))}
        </g>
        {/* Coastlines again, so the land can still be made out under the colour. */}
        {[-360, 0, 360].map(offset => (
          <path key={offset} d={WORLD_LAND_PATH} fill="none" className="stroke-ink/50" strokeWidth={0.5 * unit}
            transform={`translate(${offset - (((centerLon % 360) + 360) % 360)} 0)`} />
        ))}
        {places.map(p => (
          <g key={p.id} className="fill-ink">
            <circle cx={mapX(p.lon, centerLon)} cy={90 - p.lat} r={0.9 * unit} />
            <text x={mapX(p.lon, centerLon) + 2 * unit} y={90 - p.lat + 2 * unit} fontSize={6 * unit}>{p.name}</text>
          </g>
        ))}
        {target && (
          <>
            <path d={greatCirclePath(home, target, centerLon, 2)} fill="none" className="stroke-ink"
              strokeWidth={0.8 * unit} strokeDasharray={`${3 * unit}`} />
            <circle cx={mapX(target.lon, centerLon)} cy={90 - target.lat} r={3 * unit} fill="none"
              className="stroke-ink" strokeWidth={1.2 * unit} data-testid="coverage-target" />
          </>
        )}
        <circle cx={mapX(home.lon, centerLon)} cy={90 - home.lat} r={2.6 * unit} className="fill-ink stroke-panel"
          strokeWidth={0.8 * unit} />
      </svg>
      <div className="absolute top-1 right-1 flex gap-0.5">
        <button type="button" aria-label="Zoom out" className={button} disabled={level === 0} onClick={() => onZoom(level - 1)}>−</button>
        <button type="button" aria-label="Zoom in" className={button} disabled={level === ZOOMS.length - 1} onClick={() => onZoom(level + 1)}>+</button>
      </div>
      <div className="flex flex-wrap items-center gap-x-2 text-muted pt-0.5">
        {[...LEVELS].reverse().map(l => (
          <span key={l.id} className="flex items-center gap-1">
            <span className="inline-block w-2 h-2 rounded-sm" style={{ background: l.color }} />{l.name}
          </span>
        ))}
        <span className="flex-1" />
        {error ? <span className="text-red-400">Map failed: {error}</span>
          : ssn !== null && !areas ? <span>Drawing…</span>
            : areas?.length === 0 ? <span>Nothing reaches this map at that hour.</span> : null}
      </div>
    </div>
  );
}
