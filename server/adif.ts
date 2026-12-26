// Pure ADIF and POTA helpers, shared by the server (log store, Wavelog sync) and the
// browser (POTA export, counters). No Node or DOM imports: Vite bundles this file too.

export interface Qso {
  id: string;
  /** UTC, ISO 8601. The QSO's start time. */
  time: string;
  call: string;
  freqHz: number;
  band: string;
  /** ADIF MODE, e.g. SSB, CW, FT8. */
  mode: string;
  /** ADIF SUBMODE, e.g. USB, LSB, FT4. */
  submode: string;
  rstSent: string;
  rstRcvd: string;
  name: string;
  comment: string;
  grid: string;
  /** My park references, comma separated (more than one for an n-fer). */
  myPark: string;
  /** Their park references (park-to-park), comma separated. */
  theirPark: string;
  stationCallsign: string;
  operator: string;
  myState: string;
  myGrid: string;
  txPower: string;
}

export const BANDS: ReadonlyArray<{ band: string; minHz: number; maxHz: number }> = [
  { band: "2190m", minHz: 135_700, maxHz: 137_800 },
  { band: "630m", minHz: 472_000, maxHz: 479_000 },
  { band: "160m", minHz: 1_800_000, maxHz: 2_000_000 },
  { band: "80m", minHz: 3_500_000, maxHz: 4_000_000 },
  { band: "60m", minHz: 5_060_000, maxHz: 5_450_000 },
  { band: "40m", minHz: 7_000_000, maxHz: 7_300_000 },
  { band: "30m", minHz: 10_100_000, maxHz: 10_150_000 },
  { band: "20m", minHz: 14_000_000, maxHz: 14_350_000 },
  { band: "17m", minHz: 18_068_000, maxHz: 18_168_000 },
  { band: "15m", minHz: 21_000_000, maxHz: 21_450_000 },
  { band: "12m", minHz: 24_890_000, maxHz: 24_990_000 },
  { band: "10m", minHz: 28_000_000, maxHz: 29_700_000 },
  { band: "6m", minHz: 50_000_000, maxHz: 54_000_000 },
  { band: "4m", minHz: 70_000_000, maxHz: 71_000_000 },
  { band: "2m", minHz: 144_000_000, maxHz: 148_000_000 },
  { band: "70cm", minHz: 420_000_000, maxHz: 450_000_000 },
];

export function bandForHz(hz: number): string {
  return BANDS.find((b) => hz >= b.minHz && hz <= b.maxHz)?.band ?? "";
}

/** The modes offered in the entry form. Each maps to an ADIF MODE (and maybe SUBMODE). */
export const LOG_MODES = ["USB", "LSB", "CW", "AM", "FM", "FT8", "FT4", "PSK31", "RTTY", "JS8"] as const;
export type LogMode = (typeof LOG_MODES)[number];

export function adifMode(logMode: string): { mode: string; submode: string } {
  switch (logMode) {
    case "USB": return { mode: "SSB", submode: "USB" };
    case "LSB": return { mode: "SSB", submode: "LSB" };
    case "FT4": return { mode: "MFSK", submode: "FT4" };
    case "JS8": return { mode: "MFSK", submode: "JS8" };
    case "PSK31": return { mode: "PSK", submode: "PSK31" };
    default: return { mode: logMode, submode: "" };
  }
}

export function logModeOf(qso: Pick<Qso, "mode" | "submode">): string {
  return qso.submode || qso.mode;
}

/** The form's mode for what the radio reports. Data modes can't say which digital mode, so FT8. */
export function logModeFromRig(rigMode: string): LogMode {
  const m = (rigMode || "").toUpperCase();
  if (m.startsWith("PKT") || m.endsWith("-D") || m.startsWith("DATA")) return "FT8";
  if (m === "CW" || m === "CWR") return "CW";
  if (m === "LSB") return "LSB";
  if (m === "AM" || m === "SAM") return "AM";
  if (m.includes("FM")) return "FM";
  if (m.startsWith("RTTY")) return "RTTY";
  return "USB";
}

export function defaultRst(logMode: string): string {
  if (logMode === "CW" || logMode === "RTTY" || logMode === "PSK31") return "599";
  if (logMode === "FT8" || logMode === "FT4" || logMode === "JS8") return "";
  return "59";
}

export function utcDay(time: string | number | Date = Date.now()): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function parseParks(value: string): string[] {
  const out: string[] = [];
  for (const raw of (value || "").split(/[,;\s]+/)) {
    const ref = raw.trim().toUpperCase();
    if (ref && !out.includes(ref)) out.push(ref);
  }
  return out;
}

/** POTA references look like AU-0001 or K-1234 (prefix, dash, at least four digits). */
export function isParkRef(ref: string): boolean {
  return /^[A-Z0-9]{1,3}-\d{4,5}$/.test(ref);
}

/** Same station, band, mode, UTC day and parks: POTA would count it once. */
export function dupeKey(q: Pick<Qso, "call" | "band" | "mode" | "submode" | "time" | "myPark" | "theirPark">): string {
  return [q.call.toUpperCase(), q.band, logModeOf(q), utcDay(q.time), parseParks(q.myPark).join(","), parseParks(q.theirPark).join(",")].join("|");
}

/** QSOs that count towards the 10 needed at `park` on `day` (duplicates counted once). */
export function activationCount(qsos: readonly Qso[], park: string, day: string): number {
  const ref = parseParks(park)[0];
  if (!ref) return 0;
  const seen = new Set<string>();
  for (const q of qsos) {
    if (utcDay(q.time) !== day || !parseParks(q.myPark).includes(ref)) continue;
    seen.add(dupeKey({ ...q, myPark: ref }));
  }
  return seen.size;
}

// ADIF lengths are byte counts. POTA and Wavelog read UTF-8, but the plain ADIF string
// fields are ASCII, so fold accents and drop anything else rather than miscount.
export function adifText(value: string): string {
  return (value || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^\x20-\x7e]/gu, "?")
    .trim();
}

function field(name: string, value: string): string {
  const v = adifText(value);
  return v ? `<${name}:${v.length}>${v}` : "";
}

export interface RecordParks {
  /** My park for MY_SIG_INFO; empty to leave the park fields out. */
  myPark?: string;
  theirPark?: string;
}

export function adifRecord(q: Qso, parks: RecordParks = {}): string {
  const myParks = parseParks(q.myPark);
  const theirParks = parseParks(q.theirPark);
  const myPark = parks.myPark ?? myParks[0] ?? "";
  const theirPark = parks.theirPark ?? theirParks[0] ?? "";
  const iso = new Date(q.time).toISOString();
  return [
    field("CALL", q.call.toUpperCase()),
    field("QSO_DATE", iso.slice(0, 10).replace(/-/g, "")),
    field("TIME_ON", iso.slice(11, 19).replace(/:/g, "")),
    field("BAND", q.band),
    field("FREQ", q.freqHz > 0 ? (q.freqHz / 1e6).toFixed(6) : ""),
    field("MODE", q.mode),
    field("SUBMODE", q.submode),
    field("RST_SENT", q.rstSent),
    field("RST_RCVD", q.rstRcvd),
    field("NAME", q.name),
    field("COMMENT", q.comment),
    field("GRIDSQUARE", q.grid),
    field("STATION_CALLSIGN", q.stationCallsign),
    field("OPERATOR", q.operator),
    field("TX_PWR", q.txPower),
    field("MY_GRIDSQUARE", q.myGrid),
    field("MY_STATE", q.myState),
    myPark ? field("MY_SIG", "POTA") + field("MY_SIG_INFO", myPark) + field("MY_POTA_REF", parks.myPark ?? myParks.join(",")) : "",
    theirPark ? field("SIG", "POTA") + field("SIG_INFO", theirPark) + field("POTA_REF", parks.theirPark ?? theirParks.join(",")) : "",
    "<EOR>",
  ].join("");
}

export function adifDocument(records: string[]): string {
  return `RigControl Web log export\n<ADIF_VER:5>3.1.4<PROGRAMID:13>RigControlWeb<EOH>\n${records.join("\n")}\n`;
}

export interface PotaFile {
  filename: string;
  park: string;
  day: string;
  qsoCount: number;
  content: string;
}

/**
 * One file per park per UTC day per station callsign, which is what pota.app expects.
 * An n-fer QSO goes into each of my parks' files; a QSO with a station in several parks
 * is written once per park of theirs.
 */
export function potaFiles(qsos: readonly Qso[]): PotaFile[] {
  const groups = new Map<string, { park: string; day: string; call: string; qsos: Qso[] }>();
  for (const q of [...qsos].sort((a, b) => a.time.localeCompare(b.time))) {
    for (const park of parseParks(q.myPark)) {
      const day = utcDay(q.time);
      const call = q.stationCallsign.toUpperCase();
      const key = `${call}|${park}|${day}`;
      const group = groups.get(key) ?? { park, day, call, qsos: [] };
      group.qsos.push(q);
      groups.set(key, group);
    }
  }
  return [...groups.values()]
    .map(({ park, day, call, qsos: list }) => {
      const records: string[] = [];
      for (const q of list) {
        const theirs = parseParks(q.theirPark);
        for (const theirPark of theirs.length ? theirs : [""]) {
          records.push(adifRecord(q, { myPark: park, theirPark }));
        }
      }
      // "/" (portable calls) isn't allowed in a filename.
      const safeCall = (call || "NOCALL").replace(/[^A-Z0-9]+/g, "-");
      return {
        filename: `${safeCall}@${park.replace(/[^A-Z0-9-]+/g, "-")}-${day.replace(/-/g, "")}.adi`,
        park,
        day,
        qsoCount: list.length,
        content: adifDocument(records),
      };
    })
    .sort((a, b) => b.day.localeCompare(a.day) || a.park.localeCompare(b.park));
}
