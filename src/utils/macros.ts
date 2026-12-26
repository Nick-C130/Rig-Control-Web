// CW text macros and voice-keyer slots, F1 to F8.

export const MACRO_SLOTS = 8;

export interface CwMacro { label: string; text: string }

export const DEFAULT_CW_MACROS: CwMacro[] = [
  { label: 'CQ POTA', text: 'CQ POTA DE {MYCALL} {MYCALL} K' },
  { label: 'My call', text: '{MYCALL}' },
  { label: 'Report', text: 'UR 599 599 {PARK} {PARK} BK' },
  { label: 'TU 73', text: 'TU 73 DE {MYCALL} E E' },
  { label: 'QRZ?', text: 'QRZ? DE {MYCALL}' },
  { label: 'AGN?', text: 'AGN?' },
  { label: '73', text: '73 E E' },
  { label: '', text: '' },
];

export const DEFAULT_VOICE_LABELS = ['CQ POTA', 'My call', 'Report', 'Thanks 73', 'QRZ?', 'Park ref', '', ''];

export function expandMacro(text: string, vars: { myCall: string; park: string }): string {
  return text
    .replace(/\{MYCALL\}/gi, vars.myCall)
    .replace(/\{PARK\}/gi, vars.park)
    .replace(/\s+/g, ' ')
    .trim()
    .toUpperCase();
}
