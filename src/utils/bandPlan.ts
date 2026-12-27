// Australian amateur band data: what each licence class may transmit on, and where the
// band plan says each kind of operation belongs. All frequencies are in Hz.
//
// Privileges and power: Radiocommunications (Amateur Stations) Class Licence 2023, Schedule 2
// (in force 19 February 2024; no amendment was found when checked in December 2026).
// Segments and activity frequencies: WIA Australian Amateur Band Plan 2026, which is
// guidance, not law. Only frequencies below 30 MHz are assessed.

export type LicenceClass = 'none' | 'foundation' | 'standard' | 'advanced';

export const LICENCE_LABELS: Record<LicenceClass, string> = {
  none: 'Not set',
  foundation: 'Foundation',
  standard: 'Standard',
  advanced: 'Advanced',
};

export type SegmentUse = 'cw' | 'data' | 'voice' | 'beacon';

export interface Segment { from: number; to: number; use: SegmentUse }

export interface Band {
  id: string;
  label: string;
  /** Band edges as drawn on the band bar (widest class). */
  from: number;
  to: number;
  /** Where the band button goes before anything has been remembered for this band. */
  defaultFreq: number;
  defaultMode: 'LSB' | 'USB' | 'CW';
  segments: Segment[];
  ft8?: number;
  ft4?: number;
}

const seg = (fromKhz: number, toKhz: number, use: SegmentUse): Segment => ({ from: fromKhz * 1000, to: toKhz * 1000, use });

export const BANDS: Band[] = [
  { id: '160m', label: '160', from: 1_800_000, to: 1_875_000, defaultFreq: 1_850_000, defaultMode: 'LSB', ft8: 1_840_000,
    segments: [seg(1800, 1810, 'data'), seg(1810, 1835, 'cw'), seg(1835, 1843, 'data'), seg(1843, 1875, 'voice')] },
  { id: '80m', label: '80', from: 3_500_000, to: 3_800_000, defaultFreq: 3_620_000, defaultMode: 'LSB', ft8: 3_573_000,
    segments: [seg(3500, 3535, 'cw'), seg(3535, 3570, 'voice'), seg(3570, 3600, 'data'), seg(3600, 3700, 'voice'), seg(3776, 3800, 'voice')] },
  { id: '40m', label: '40', from: 7_000_000, to: 7_300_000, defaultFreq: 7_090_000, defaultMode: 'LSB', ft8: 7_074_000, ft4: 7_047_500,
    segments: [seg(7000, 7040, 'cw'), seg(7040, 7060, 'data'), seg(7060, 7074, 'voice'), seg(7074, 7080, 'data'), seg(7080, 7300, 'voice')] },
  { id: '30m', label: '30', from: 10_100_000, to: 10_150_000, defaultFreq: 10_118_000, defaultMode: 'CW', ft8: 10_136_000, ft4: 10_140_000,
    segments: [seg(10100, 10120, 'cw'), seg(10120, 10131, 'voice'), seg(10131, 10150, 'data')] },
  { id: '20m', label: '20', from: 14_000_000, to: 14_350_000, defaultFreq: 14_285_000, defaultMode: 'USB', ft8: 14_074_000, ft4: 14_080_000,
    segments: [seg(14000, 14070, 'cw'), seg(14070, 14099, 'data'), seg(14099, 14101, 'beacon'), seg(14101, 14112, 'data'), seg(14112, 14350, 'voice')] },
  { id: '17m', label: '17', from: 18_068_000, to: 18_168_000, defaultFreq: 18_130_000, defaultMode: 'USB', ft8: 18_100_000, ft4: 18_104_000,
    segments: [seg(18068, 18095, 'cw'), seg(18095, 18109, 'data'), seg(18109, 18111, 'beacon'), seg(18111, 18168, 'voice')] },
  { id: '15m', label: '15', from: 21_000_000, to: 21_450_000, defaultFreq: 21_285_000, defaultMode: 'USB', ft8: 21_074_000, ft4: 21_140_000,
    segments: [seg(21000, 21070, 'cw'), seg(21070, 21149, 'data'), seg(21149, 21151, 'beacon'), seg(21151, 21450, 'voice')] },
  { id: '12m', label: '12', from: 24_890_000, to: 24_990_000, defaultFreq: 24_950_000, defaultMode: 'USB', ft8: 24_915_000, ft4: 24_919_000,
    segments: [seg(24890, 24910, 'cw'), seg(24910, 24929, 'data'), seg(24929, 24931, 'beacon'), seg(24931, 24990, 'voice')] },
  { id: '10m', label: '10', from: 28_000_000, to: 29_700_000, defaultFreq: 28_450_000, defaultMode: 'USB', ft8: 28_074_000, ft4: 28_180_000,
    segments: [seg(28000, 28070, 'cw'), seg(28070, 28190, 'data'), seg(28190, 28300, 'beacon'), seg(28300, 29100, 'voice')] },
];

type Range = [number, number];
const COMMON: Range[] = [[3_500_000, 3_700_000], [7_000_000, 7_300_000], [21_000_000, 21_450_000], [28_000_000, 29_700_000]];

/** Frequency ranges each class may transmit in, below 30 MHz (contiguous ranges already merged). */
export const PRIVILEGES: Record<Exclude<LicenceClass, 'none'>, Range[]> = {
  foundation: COMMON,
  standard: [...COMMON, [14_000_000, 14_350_000]],
  advanced: [
    ...COMMON, [1_800_000, 1_875_000], [3_776_000, 3_800_000], [10_100_000, 10_150_000], [14_000_000, 14_350_000],
    [18_068_000, 18_168_000], [24_890_000, 24_990_000],
  ],
};

/** Watts: `ssb` is peak envelope power for SSB (J3E/R3E), `other` is mean power for everything else. */
export const POWER_LIMITS: Record<Exclude<LicenceClass, 'none'>, { ssb: number; other: number }> = {
  foundation: { ssb: 10, other: 10 },
  standard: { ssb: 100, other: 30 },
  advanced: { ssb: 400, other: 120 },
};

/** The highest power to offer: the radio's maximum, or the licence class limit for this mode if lower. */
export function powerLimitWatts(licence: LicenceClass, mode: string, radioMaxWatts: number): number {
  if (licence === 'none') return radioMaxWatts;
  const ssb = /^(PKT)?[UL]SB$/i.test(mode);
  return Math.min(radioMaxWatts, POWER_LIMITS[licence][ssb ? 'ssb' : 'other']);
}

export const HF_LIMIT_HZ = 30_000_000;

export function bandForFreq(hz: number): Band | null {
  return BANDS.find(b => hz >= b.from && hz <= b.to) ?? null;
}

export function classHasBand(cls: LicenceClass, band: Band): boolean {
  if (cls === 'none') return true;
  return PRIVILEGES[cls].some(([from, to]) => from < band.to && to > band.from);
}

export type ModeClass = 'cw' | 'data' | 'voice';

export function modeClass(mode: string): ModeClass {
  const m = mode.toUpperCase();
  if (m.startsWith('CW')) return 'cw';
  if (m.startsWith('PKT') || m.startsWith('RTTY') || m.endsWith('-D')) return 'data';
  return 'voice';
}

/** The spectrum a transmission occupies, from the dial frequency, mode and filter width. */
export function occupiedRange(hz: number, mode: string, bandwidthHz?: number): Range {
  const m = mode.toUpperCase();
  if (m.startsWith('CW')) return [hz - 100, hz + 100];
  if (m.startsWith('RTTY')) return [hz - 300, hz + 300];
  if (m.startsWith('AM')) return [hz - 3000, hz + 3000];
  if (m.startsWith('FM') || m === 'PKTFM') return [hz - 8000, hz + 8000];
  // Sideband: the receive filter width stands in for the transmit width, capped at 3 kHz.
  const width = bandwidthHz && bandwidthHz > 0 ? Math.min(bandwidthHz, 3000) : 2700;
  return m.includes('LSB') ? [hz - width, hz] : [hz, hz + width];
}

export interface PrivilegeInput {
  licence: LicenceClass;
  frequencyHz: number;
  mode: string;
  bandwidthHz?: number;
  /** Power setting as a fraction of the radio's maximum (0..1). */
  rfPower?: number;
  radioMaxWatts: number;
}

/** Reasons transmitting now would break the licence. Empty when fine or not assessable. */
export function privilegeWarnings(i: PrivilegeInput): string[] {
  const { licence, frequencyHz: hz } = i;
  if (licence === 'none' || !Number.isFinite(hz) || hz <= 0 || hz >= HF_LIMIT_HZ || !i.mode) return [];
  const name = LICENCE_LABELS[licence];
  const warnings: string[] = [];
  const [lo, hi] = occupiedRange(hz, i.mode, i.bandwidthHz);
  if (!PRIVILEGES[licence].some(([from, to]) => lo >= from && hi <= to)) {
    const inside = PRIVILEGES[licence].some(([from, to]) => hz >= from && hz <= to);
    warnings.push(inside
      ? `Your signal would cross the ${name} band edge. Move further inside the band.`
      : `Outside ${name} privileges. Do not transmit here.`);
  }
  if (i.rfPower !== undefined && Number.isFinite(i.rfPower)) {
    const watts = Math.round(i.rfPower * i.radioMaxWatts);
    const ssb = /^(PKT)?[UL]SB$/i.test(i.mode);
    const limit = POWER_LIMITS[licence][ssb ? 'ssb' : 'other'];
    if (watts > limit) warnings.push(`Power is about ${watts} W; the ${name} limit here is ${limit} W.`);
  }
  return warnings;
}

export function segmentAt(hz: number): Segment | null {
  return bandForFreq(hz)?.segments.find(s => hz >= s.from && hz < s.to) ?? null;
}

export interface ScanRange { from: number; to: number; step: number; label: string }

const SCAN_USE_LABEL: Record<SegmentUse, string> = { cw: 'CW', data: 'data', voice: 'voice', beacon: 'beacons' };

/**
 * What a band scan covers: the band-plan section around this frequency (joined to any neighbours
 * with the same use), and a step to suit the mode. Null outside the band plan.
 */
export function scanRange(hz: number, mode: string): ScanRange | null {
  const band = bandForFreq(hz);
  if (!band) return null;
  const { segments } = band;
  let first = segments.findIndex(s => hz >= s.from && hz <= s.to);
  if (first < 0) return null;
  let last = first;
  const { use } = segments[first];
  while (segments[first - 1]?.use === use && segments[first - 1].to === segments[first].from) first--;
  while (segments[last + 1]?.use === use && segments[last + 1].from === segments[last].to) last++;
  let from = segments[first].from;
  let to = segments[last].to;
  const m = mode.toUpperCase();
  // On sideband the signal sits to one side of the dial, so stop short of that edge.
  if (m === 'USB') to -= 2000;
  if (m === 'LSB') from += 2000;
  const step = m.startsWith('CW') ? 300 : m.startsWith('AM') || m.endsWith('FM') ? 5000 : m === 'USB' || m === 'LSB' ? 1000 : 500;
  return { from, to, step, label: `${SCAN_USE_LABEL[use]} ${segments[first].from / 1000}-${segments[last].to / 1000} kHz` };
}

export interface Preset { id: string; label: string; freq: number; mode: string; note?: string; temp?: boolean }

const preset = (label: string, khz: number, mode: string): Preset => ({ id: `${label}-${khz}`, label, freq: Math.round(khz * 1000), mode });

export const DEFAULT_PRESETS: Preset[] = [
  ...BANDS.filter(b => b.ft8).map(b => preset(`FT8 ${b.label}`, b.ft8! / 1000, 'PKTUSB')),
  ...BANDS.filter(b => b.ft4).map(b => preset(`FT4 ${b.label}`, b.ft4! / 1000, 'PKTUSB')),
  preset('CW QRP 80', 3530, 'CW'), preset('CW QRP 40', 7030, 'CW'), preset('CW QRP 20', 14060, 'CW'),
  preset('CW QRP 15', 21060, 'CW'), preset('CW QRP 10', 28060, 'CW'),
  preset('SSB QRP 40', 7090, 'LSB'), preset('SSB QRP 20', 14285, 'USB'),
  preset('SSB QRP 15', 21385, 'USB'), preset('SSB QRP 10', 28360, 'USB'),
];

/** The mode to send to a radio that may not list the wanted one (PKTUSB falls back to USB). */
export function supportedMode(wanted: string, available: string[]): string {
  if (available.length === 0 || available.includes(wanted)) return wanted;
  if (wanted === 'PKTUSB') return 'USB';
  if (wanted === 'PKTLSB') return 'LSB';
  return wanted;
}
