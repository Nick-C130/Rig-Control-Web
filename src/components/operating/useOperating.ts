import { useCallback, useMemo } from "react";
import type { Socket } from "socket.io-client";
import {
  DEFAULT_PRESETS, powerLimitWatts, privilegeWarnings, supportedMode, type Band, type LicenceClass, type Preset,
} from "../../utils/bandPlan";
import { useStoredState } from "../../hooks/useStoredState";
import { useBandMemory } from "../../hooks/useBandMemory";
import { useTxMacros } from "../../hooks/useTxMacros";
import type { LicenceSettings, OperatingContextValue } from "./OperatingContext";

const DEFAULT_LICENCE: LicenceSettings = { licence: "none", radioMaxWatts: null };
/** Hamlib model number of the Xiegu G90, a 20 W radio. */
const G90_MODEL = 3088;

interface Options {
  socket: Socket | null;
  callsign: string;
  connected: boolean;
  frequency: string;
  /** When the radio last reported; unchanged until the first report after connecting. */
  statusStamp?: number;
  mode: string;
  bandwidth: number | string;
  rfPower: number | undefined;
  /** The power slider's position (0..1), which leads the radio while it is being dragged. */
  powerSetting: number;
  setPowerSetting: (fraction: number) => void;
  powerRange: { min: number; max: number };
  rigNumber: number | string;
  /** Full power as the radio reports it, when it does. */
  maxWatts?: number;
  availableModes: string[];
  park: string;
  setFrequency: (hz: string) => void;
  setMode: (mode: string) => void;
}

/** State behind the tools under the VFO; App provides it through OperatingContext. */
export function useOperating(o: Options): OperatingContextValue {
  const [licenceSettings, setLicenceSettings] = useStoredState(o.callsign, "licence-settings", DEFAULT_LICENCE);
  const [presets, setPresets] = useStoredState<Preset[]>(o.callsign, "freq-presets", DEFAULT_PRESETS);
  const recallBand = useBandMemory(o.callsign, o.connected, o.frequency, o.mode, o.statusStamp);
  const macros = useTxMacros({ socket: o.socket, callsign: o.callsign, connected: o.connected, mode: o.mode, park: o.park });

  const frequencyHz = Number(o.frequency) || 0;
  const bandwidthHz = Number(o.bandwidth) || 0;
  const licence = licenceSettings.licence;
  const radioMaxWatts = licenceSettings.radioMaxWatts || o.maxWatts || (Number(o.rigNumber) === G90_MODEL ? 20 : 100);

  const { availableModes, setFrequency, setMode, mode } = o;
  // Frequency first: the band being left must not be remembered with the new band's mode.
  const goTo = useCallback((freq: number, wanted: string) => {
    setFrequency(String(freq));
    // Always sent: just after connecting, the mode on screen may not be the radio's yet.
    setMode(supportedMode(wanted, availableModes));
  }, [availableModes, setFrequency, setMode]);

  const goToBand = (band: Band) => { const m = recallBand(band); goTo(m.freq, m.mode); };

  const warnings = useMemo(
    () => (o.connected ? privilegeWarnings({ licence, frequencyHz, mode: o.mode, bandwidthHz, rfPower: o.rfPower, radioMaxWatts }) : []),
    [o.connected, licence, frequencyHz, o.mode, bandwidthHz, o.rfPower, radioMaxWatts],
  );

  return {
    socket: o.socket,
    connected: o.connected,
    powerWatts: o.connected && o.rfPower !== undefined && Number.isFinite(o.rfPower) ? Math.round(o.rfPower * radioMaxWatts) : null,
    frequencyHz,
    mode,
    bandwidthHz,
    licence,
    setLicence: (next: LicenceClass) => setLicenceSettings(prev => ({ ...prev, licence: next })),
    radioMaxWatts,
    powerSetting: o.powerSetting,
    setPowerSetting: o.setPowerSetting,
    powerRange: o.powerRange,
    setRadioMaxWatts: (watts: number) => setLicenceSettings(prev => ({ ...prev, radioMaxWatts: watts > 0 ? Math.min(2000, watts) : null })),
    powerLimitWatts: powerLimitWatts(licence, o.mode, radioMaxWatts),
    warnings,
    /** Moves the VFO, leaving the mode alone. */
    tune: (hz: number) => setFrequency(String(hz)),
    goTo,
    goToBand,
    presets,
    setPresets,
    macros,
  };
}
