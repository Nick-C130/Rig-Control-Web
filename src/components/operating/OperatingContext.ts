import { createContext } from "react";
import type { Socket } from "socket.io-client";
import type { LicenceClass, Band, Preset } from "../../utils/bandPlan";
import type { TxMacros } from "../../hooks/useTxMacros";

export interface LicenceSettings {
  licence: LicenceClass;
  /** The radio's maximum output, used to turn the power setting into watts. */
  radioMaxWatts: number | null;
}

export interface OperatingContextValue {
  socket: Socket | null;
  connected: boolean;
  /** The radio's power setting in watts, when it reports one. */
  powerWatts: number | null;
  frequencyHz: number;
  mode: string;
  bandwidthHz: number;
  licence: LicenceClass;
  setLicence: (licence: LicenceClass) => void;
  radioMaxWatts: number;
  setRadioMaxWatts: (watts: number) => void;
  /** The most the power slider may be set to: the radio's maximum, or the licence limit if lower. */
  powerLimitWatts: number;
  warnings: string[];
  goToBand: (band: Band) => void;
  goTo: (freq: number, mode: string) => void;
  /** Moves the VFO, leaving the mode alone. */
  tune: (hz: number) => void;
  presets: Preset[];
  setPresets: (next: Preset[] | ((prev: Preset[]) => Preset[])) => void;
  /** A scan stops on a signal at least this strong, in dB relative to S9. */
  scanLevel: number;
  setScanLevel: (db: number) => void;
  macros: TxMacros;
}

// Provided once in App so the tools under the VFO need no prop threading through the layouts.
export const OperatingContext = createContext<OperatingContextValue | null>(null);
