// How a signal report looks on the contact map. Readability (1-5) sets the line pattern,
// strength the colour: S1 red, S9 green, S9+40 blue, graduated in between. Pure.

export interface ReportStyle {
  /** null when the report isn't RS(T), e.g. an FT8 dB report: draw it plain. */
  color: string | null;
  /** SVG dash arrays; undefined is a solid line. */
  line: string | undefined;
  ring: string | undefined;
}

// Indexed by readability: 1 is small dots, then ever longer dashes up to solid at 5.
const LINE = [undefined, "2 4", "5 4", "9 4", "16 4", undefined];
// The ring is only about 45 px round, so its pattern is tighter.
const RING = [undefined, "1.5 3", "3 3", "6 3", "10 3", undefined];

// "59", "599", "59+20", "5 9 +10dB"
const RST = /^([1-5])\s*([1-9])\s*[1-9]?\s*(?:\+\s*(\d{1,2}))?\s*(?:db)?$/i;

export function reportStyle(report: string): ReportStyle {
  const match = RST.exec((report || "").trim());
  if (!match) return { color: null, line: undefined, ring: undefined };
  const [, r, s, over] = match;
  // Hue runs red (0) through green (120) at S9 to blue (240) at S9+40.
  const hue = over && s === "9" ? 120 + Math.min(Number(over), 40) * 3 : (Number(s) - 1) * 15;
  return { color: `hsl(${hue}, 85%, 55%)`, line: LINE[Number(r)], ring: RING[Number(r)] };
}
