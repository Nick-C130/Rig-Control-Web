import { createContext } from "react";
import type { LicenceClass, Band, Preset } from "../../utils/bandPlan";
import type { TxMacros } from "../../hooks/useTxMacros";

export interface LicenceSettings {
  licence: LicenceClass;
  /** The radio's maximum output, used to turn the power setting into watts. */
  radioMaxWatts: number | null;
}

export interface OperatingContextValue {
  connected: boolean;
  frequencyHz: number;
  mode: string;
  bandwidthHz: number;
  rfPower: number | undefined;
  licence: LicenceClass;
  setLicence: (licence: LicenceClass) => void;
  radioMaxWatts: number;
  setRadioMaxWatts: (watts: number) => void;
  setPower: (fraction: number) => void;
  warnings: string[];
  note: string | null;
  goToBand: (band: Band) => void;
  goTo: (freq: number, mode: string) => void;
  /** Moves the VFO, leaving the mode alone. */
  tune: (hz: number) => void;
  presets: Preset[];
  setPresets: (next: Preset[] | ((prev: Preset[]) => Preset[])) => void;
  macros: TxMacros;
}

// Provided once in App so the tools under the VFO need no prop threading through the layouts.
export const OperatingContext = createContext<OperatingContextValue | null>(null);
