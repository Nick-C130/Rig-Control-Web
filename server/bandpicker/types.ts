// Band picker stage 0: what a recording session holds, and what the summary says.
// Type-only for the browser.
import type { PskSpot } from "../pskReporter.ts";

export const ANTENNAS = ["efhw", "dipole", "vertical", "other"] as const;
export type Antenna = (typeof ANTENNAS)[number];

export interface Setup {
  antenna: Antenna;
  /** Free text: height, direction, slope. */
  hang: string;
  powerW: number;
}

/** One line of a session file. Times are ms since epoch. */
export type SessionRecord =
  | ({ k: "start"; at: number; call: string; grid: string } & Setup)
  | ({ k: "setup"; at: number } & Setup)
  | { k: "grid"; at: number; grid: string }
  | { k: "feed"; at: number; up: boolean }
  /** An FT8 transmission the app saw the rig make. */
  | { k: "tx"; at: number; until: number; band: string }
  | { k: "spot"; spot: PskSpot }
  | { k: "end"; at: number; reason: string };

export interface Session { id: string; records: SessionRecord[] }

export interface BandResult {
  band: string;
  /** Reports of this station. */
  reportsOfMe: number;
  receiversOfMe: number;
  /** Most distinct receivers hearing nearby stations in any 15 minutes. */
  nearbyPeak: number;
  /** Receivers that reported both this station and nearby ones. */
  compared: number;
  /** Median of (my SNR - nearby stations' SNR) over those receivers, dB. */
  medianDiff: number | null;
  /** Receiver-to-receiver scatter of that difference, dB. Null under 5 receivers. */
  scatter: number | null;
  /** Receivers that heard nearby stations while this station transmitted, but never reported it. */
  missed: number;
}

export interface SetupResult extends Setup {
  grid: string;
  sessions: number;
  transmissions: number;
  bands: BandResult[];
}

export interface Summary {
  radiusKm: number;
  setups: SetupResult[];
  /** Per radius: bands where nearby stations reached 10 receivers in 15 minutes. */
  gate: { radiusKm: number; bands: string[] }[];
}

export interface SessionInfo {
  id: string;
  startedAt: number;
  endedAt: number;
  antenna: Antenna;
  grid: string;
  reportsOfMe: number;
}

export interface Recording extends Setup {
  id: string;
  startedAt: number;
  call: string;
  grid: string;
  feedUp: boolean;
  reportsOfMe: number;
  nearbyReports: number;
  transmissions: number;
}

export interface BandPickerState {
  recording: Recording | null;
  station: { call: string; grid: string };
  lastSetup: Setup;
  sessions: SessionInfo[];
  /** Why the last recording stopped by itself, if it did. */
  notice: string;
}
