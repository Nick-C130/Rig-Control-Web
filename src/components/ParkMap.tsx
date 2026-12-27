import React, { useEffect, useMemo, useState } from "react";
import type { Socket } from "socket.io-client";
import { cn } from "../utils";
import { distanceKm, gridToLatLon, type LatLon } from "../utils/propagation";
import { gridSquare, shapePath, toKm } from "../utils/parkMap";
import { useParksState, type MapPark } from "../hooks/useParks";
import type { LogReply } from "../hooks/useLogbook";

const RADII_KM = [5, 20, 100];
const LABELLED = 6;

/** The nearest parks in view whose labels would not sit on each other. */
function labels<T extends { pin: { x: number; y: number } }>(drawn: T[], radius: number, unit: number): T[] {
  const out: T[] = [];
  for (const d of drawn) {
    if (out.length === LABELLED) break;
    if (Math.abs(d.pin.x) > radius * 1.3 || Math.abs(d.pin.y) > radius * 0.9) continue;
    if (out.some((o) => Math.abs(o.pin.x - d.pin.x) < unit * 15 && Math.abs(o.pin.y - d.pin.y) < unit * 3)) continue;
    out.push(d);
  }
  return out;
}

/**
 * Park borders around my park (or my grid), from what has been downloaded. There are no
 * roads or streets, so it works with no internet, and it redraws only when its data does.
 */
function ParkMap({ socket, request, myPark, myGrid }: {
  socket: Socket | null;
  request: (event: string, data?: unknown) => Promise<LogReply>;
  myPark: string;
  myGrid: string;
}) {
  const downloads = useParksState(socket, request);
  const [radius, setRadius] = useState(20);
  const [picked, setPicked] = useState("");
  const [data, setData] = useState<{ centre: LatLon; parks: MapPark[] } | null>(null);
  const [error, setError] = useState("");
  const place = myPark || myGrid;
  const stamp = `${downloads?.listAt}|${downloads?.areas.map((a) => a.at).join()}`;

  useEffect(() => {
    let stale = false;
    void request("parks:map", { place, radiusKm: radius * 1.5 }).then((reply) => {
      if (stale) return;
      setData(reply.ok ? { centre: reply.centre, parks: reply.parks } : null);
      setError(reply.ok ? "" : reply.error ?? "");
    });
    return () => {
      stale = true;
    };
  }, [request, place, radius, stamp]);

  const drawn = useMemo(
    () => (data?.parks ?? []).map((p) => ({
      park: p,
      pin: toKm(data!.centre, p.lat, p.lon),
      paths: p.shapes?.map((s) => shapePath(data!.centre, s)) ?? [],
    })),
    [data],
  );

  if (downloads && !downloads.count) {
    return <p className="text-[0.625rem] text-muted">Download the park list under Parks to see parks here.</p>;
  }
  if (!data) return <p className="text-[0.625rem] text-muted">{error || "Loading parks…"}</p>;

  const view = { x: -radius * 1.5, y: -radius, width: radius * 3, height: radius * 2 };
  const unit = view.width / 100;
  const grid = gridToLatLon(myGrid);
  const square = grid && gridSquare(myGrid, data.centre, grid);
  const chosen = data.parks.find((p) => p.ref === picked);

  return (
    <div className="space-y-0.5">
      <div className="flex gap-1">
        {RADII_KM.map((km) => (
          <button key={km} type="button" onClick={() => setRadius(km)} aria-pressed={radius === km}
            className={cn("px-1.5 rounded border text-[0.625rem]", radius === km ? "border-emerald-500 text-ink" : "border-line text-muted")}>
            {km} km
          </button>
        ))}
      </div>
      <svg viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} role="img" aria-label="Map of park borders"
        data-testid="park-map" className="w-full aspect-[3/2] rounded border border-line bg-panel-2">
        {drawn.map(({ park, pin, paths }) => (
          <g key={park.ref} data-testid="park-shape" onClick={() => setPicked(park.ref)} className="cursor-pointer">
            <title>{`${park.ref} ${park.name}`}</title>
            {paths.map((d, i) => (
              <path key={i} d={d} fillRule="evenodd" vectorEffect="non-scaling-stroke" data-testid="park-border"
                strokeWidth={park.ref === picked || park.ref === myPark ? 2.5 : 1}
                className={cn("stroke-emerald-500", park.ref === myPark ? "fill-emerald-500/35" : "fill-emerald-500/15")} />
            ))}
            {!paths.length && <circle cx={pin.x} cy={pin.y} r={unit * 0.9} className="fill-amber-500" data-testid="park-pin" />}
          </g>
        ))}
        {labels(drawn, radius, unit).map(({ park, pin }) => (
          <text key={park.ref} x={pin.x} y={pin.y - unit} textAnchor="middle" fontSize={unit * 2.6}
            className="fill-ink pointer-events-none">{park.ref}</text>
        ))}
        {square && <rect {...square} fill="none" vectorEffect="non-scaling-stroke" strokeDasharray="4 3" className="stroke-ink" />}
      </svg>
      <p className="text-[0.625rem] text-muted" data-testid="park-caption">
        {chosen
          ? `${chosen.ref} ${chosen.name}: pin ${Math.round(distanceKm(data.centre, chosen))} km away${chosen.shapes ? "" : ", no border available"}`
          : data.parks.length ? "Tap a park for its name." : "No parks within this distance."}
      </p>
      <p className="text-[0.625rem] text-muted">
        Green: border. Dot: pin only, no border. Dashed: your grid square. Borders are approximate, so check signs on the ground.
        {" "}Borders: CAPAD, © Commonwealth of Australia (DCCEEW).
      </p>
    </div>
  );
}

export default React.memo(ParkMap);
