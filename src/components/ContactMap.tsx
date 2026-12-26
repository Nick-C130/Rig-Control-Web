import React, { useMemo } from "react";
import { WORLD_LAND_PATH } from "../assets/worldLand";
import { distanceKm, greatCirclePath, mapX, type LatLon } from "../utils/propagation";
import { fitView, type PlacedContact } from "../utils/contactMap";

/**
 * Contacts from my location. `focus` is the station being entered: the map zooms to that
 * path alone; otherwise it fits them all. Drawn from bundled coastlines, so it works
 * offline, and redraws only when its inputs change (no animation, for battery).
 */
function ContactMap({ home, contacts, focus }: {
  home: LatLon | null;
  contacts: PlacedContact[];
  focus: PlacedContact | null;
}) {
  const centre = home?.lon ?? focus?.at.lon ?? 0;
  const view = useMemo(
    () => fitView(home, (focus ? [focus] : contacts).map((c) => c.at)),
    [home, contacts, focus],
  );
  const unit = view.width / 100;
  const shift = ((centre % 360) + 360) % 360;
  const x = (p: LatLon) => mapX(p.lon, centre);
  const km = focus && home ? Math.round(distanceKm(home, focus.at)) : null;

  const contact = (c: PlacedContact, key: string, strong: boolean) => (
    <g key={key} data-testid={strong ? "map-focus" : "map-contact"} opacity={focus && !strong ? 0.25 : 1}>
      {home && (
        <path d={greatCirclePath(home, c.at, centre, 3)} fill="none" vectorEffect="non-scaling-stroke"
          strokeWidth={strong ? 2 : 1} strokeDasharray={c.approximate ? "4 3" : undefined}
          className={strong ? "stroke-amber-400" : "stroke-emerald-500"} />
      )}
      <circle cx={x(c.at)} cy={90 - c.at.lat} r={unit * (strong ? 1.6 : 1.1)} vectorEffect="non-scaling-stroke" strokeWidth={1.5}
        className={c.approximate
          ? (strong ? "fill-panel stroke-amber-400" : "fill-panel stroke-emerald-500")
          : (strong ? "fill-amber-400" : "fill-emerald-500")}>
        <title>{`${c.call}${c.approximate ? " (rough position)" : ""}`}</title>
      </circle>
    </g>
  );

  return (
    <div className="space-y-0.5">
      <svg viewBox={`${view.x} ${view.y} ${view.width} ${view.height}`} role="img" aria-label="Map of contacts"
        data-testid="contact-map" className="w-full aspect-[2/1] rounded border border-line bg-panel-2">
        {[-360, 0, 360].map((offset) => (
          <path key={offset} d={WORLD_LAND_PATH} fillRule="evenodd" vectorEffect="non-scaling-stroke"
            className="fill-ink/15 stroke-ink/30" strokeWidth={0.5} transform={`translate(${offset - shift} 0)`} />
        ))}
        {contacts.map((c, i) => contact(c, `${c.call}-${i}`, false))}
        {focus && contact(focus, "focus", true)}
        {home && (
          <circle cx={x(home)} cy={90 - home.lat} r={unit * 1.4} className="fill-ink">
            <title>My location</title>
          </circle>
        )}
      </svg>
      <p className="text-[0.625rem] text-muted" data-testid="map-caption">
        {!home
          ? "Set your grid to draw paths."
          : focus
            ? `${focus.call}: ${focus.approximate ? "about " : ""}${km} km`
            : `${contacts.length} contact${contacts.length === 1 ? "" : "s"} mapped`}
        {(focus?.approximate || (!focus && contacts.some((c) => c.approximate))) && " · dashed = rough position from callsign"}
      </p>
    </div>
  );
}

export default React.memo(ContactMap);
