import React, { useMemo } from "react";
import { WORLD_LAND_PATH } from "../assets/worldLand";
import { distanceKm, greatCirclePath, mapX, type LatLon } from "../utils/propagation";
import { fitView, type PlacedContact } from "../utils/contactMap";
import { reportStyle } from "../utils/reportStyle";

const PLAIN = "#9ca3af"; // a report that isn't RS(T)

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

  // The path shows the report I sent, the ring at their end the one I received.
  const contact = (c: PlacedContact, key: string, strong: boolean) => {
    const sent = reportStyle(c.rstSent ?? "");
    const rcvd = reportStyle(c.rstRcvd ?? "");
    return (
      <g key={key} data-testid={strong ? "map-focus" : "map-contact"}
        opacity={(focus && !strong ? 0.25 : 1) * (c.approximate ? 0.6 : 1)}>
        {home && (
          <path d={greatCirclePath(home, c.at, centre, 3)} fill="none" vectorEffect="non-scaling-stroke"
            data-testid="map-path" strokeWidth={strong ? 3 : 2} strokeDasharray={sent.line}
            stroke={sent.color ?? PLAIN} />
        )}
        <circle cx={x(c.at)} cy={90 - c.at.lat} r={unit * (strong ? 2.2 : 1.8)} vectorEffect="non-scaling-stroke"
          data-testid="map-ring" strokeWidth={strong ? 2.5 : 2} strokeDasharray={rcvd.ring}
          stroke={rcvd.color ?? PLAIN} className="fill-panel">
          <title>{`${c.call}: sent ${c.rstSent || "-"}, received ${c.rstRcvd || "-"}${c.approximate ? " (rough position)" : ""}`}</title>
        </circle>
      </g>
    );
  };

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
        {(focus?.approximate || (!focus && contacts.some((c) => c.approximate))) && " · faded = rough position from callsign"}
      </p>
      <p className="text-[0.625rem] text-muted">
        Line: report sent. Ring: received. S1 red, S9 green, +40 blue; solid R5 to dots R1.
      </p>
    </div>
  );
}

export default React.memo(ContactMap);
