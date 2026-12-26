import { useEffect, useRef } from "react";
import { bandForFreq, type Band } from "../utils/bandPlan";
import { useStoredState } from "./useStoredState";

export type BandMemory = Record<string, { freq: number; mode: string }>;

const EMPTY: BandMemory = {};
/** How long the radio must sit still before a frequency counts as the band's last one. */
export const BAND_MEMORY_DELAY_MS = 1500;

export function useBandMemory(callsign: string, connected: boolean, frequency: string, mode: string, statusStamp?: number) {
  const [memory, setMemory] = useStoredState<BandMemory>(callsign, "band-memory", EMPTY);
  const memoryRef = useRef(memory);
  memoryRef.current = memory;

  // Until the radio reports, the status on screen is the last session's (or a placeholder).
  const staleStamp = useRef(statusStamp);
  if (!connected) staleStamp.current = statusStamp;
  const live = connected && statusStamp !== staleStamp.current;

  useEffect(() => {
    const freq = Number(frequency);
    const band = bandForFreq(freq);
    if (!live || !band || !mode) return;
    const timer = setTimeout(() => setMemory(prev => ({ ...prev, [band.id]: { freq, mode } })), BAND_MEMORY_DELAY_MS);
    return () => clearTimeout(timer);
  }, [live, frequency, mode, setMemory]);

  /** Where a band button should go. */
  return (band: Band) => memoryRef.current[band.id] ?? { freq: band.defaultFreq, mode: band.defaultMode };
}

