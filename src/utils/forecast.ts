/// <reference types="vite/client" />
// The 24-hour band forecast: VOACAP predictions (utils/voacap) from the station's
// grid to one destination. Everything it needs is in the app or in localStorage,
// so it works with no internet.
import { predictCircuit } from "./voacap/engine";
import { parseMonthData, type MonthData } from "./voacap/maps";
import type { LatLon } from "./propagation";

/** G90 HF bands with a frequency to predict each at, MHz. */
export const FORECAST_BANDS = [
  ["80m", 3.6], ["40m", 7.1], ["30m", 10.12], ["20m", 14.2], ["17m", 18.12],
  ["15m", 21.2], ["12m", 24.93], ["10m", 28.4],
] as const;

export const DESTINATIONS = [
  ["sydney", "Sydney", "QF56"], ["melbourne", "Melbourne", "QF22"], ["brisbane", "Brisbane", "QG62"],
  ["adelaide", "Adelaide", "PF95"], ["perth", "Perth", "OF78"], ["nz", "New Zealand", "RE78"],
  ["japan", "Japan", "PM95"], ["usw", "US west coast", "DM04"], ["use", "US east coast", "FN20"],
  ["europe", "Europe", "JO50"],
] as const;

/** Signal needed, as VOACAP's "required SNR": dB in a 1 Hz bandwidth. */
export const MODES = { ssb: ["SSB", 38], cw: ["CW", 24], ft8: ["FT8", 13] } as const;
export type ForecastMode = keyof typeof MODES;

/** Man-made noise at 3 MHz, dB below 1 W, in VOACAP's usual categories. */
export const NOISE = { rural: ["Quiet (rural)", 150], suburb: ["Suburb", 145] } as const;
export type ForecastNoise = keyof typeof NOISE;

/** The signal each mode needs, weakest first, with the colour it is drawn in: red low, blue best. */
export const LEVELS = [
  { id: "wspr", name: "WSPR", snr: 6, color: "#dc2626" },
  { id: "ft8", name: "FT8", snr: MODES.ft8[1], color: "#f59e0b" },
  { id: "cw", name: "CW", snr: MODES.cw[1], color: "#16a34a" },
  { id: "ssb", name: "SSB", snr: MODES.ssb[1], color: "#3b82f6" },
] as const;

/** The most demanding mode a signal is good enough for. */
export const levelFor = (snr: number) => [...LEVELS].reverse().find(l => snr >= l.snr) ?? null;

// --- solar activity ---------------------------------------------------------

/** VOACAP's sunspot number for a solar flux, from ITU-R P.371's relation between them. */
export function ssnFromSfi(sfi: number): number {
  const a = 0.00089, b = 0.728, c = 63.7 - sfi;
  return Math.max(0, (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a));
}

export interface SfiReading { day: string; sfi: number }

const SFI_KEY = "forecast-sfi";
const KEEP_DAYS = 30;

export function loadSfi(): SfiReading[] {
  try {
    const list = JSON.parse(localStorage.getItem(SFI_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter(r => typeof r?.day === "string" && r.sfi > 0) : [];
  } catch {
    return [];
  }
}

/** Keeps one solar flux reading a day, for the last 30 days, for use offline. */
export function rememberSfi(sfi: number, fetchedAt: number): SfiReading[] {
  if (!(sfi > 0)) return loadSfi();
  const day = new Date(fetchedAt).toISOString().slice(0, 10);
  const oldest = new Date(fetchedAt - KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
  const list = [...loadSfi().filter(r => r.day !== day && r.day > oldest), { day, sfi }]
    .sort((a, b) => a.day.localeCompare(b.day));
  localStorage.setItem(SFI_KEY, JSON.stringify(list));
  return list;
}

/** The model wants a smoothed figure, so average what has been seen. */
export function averageSfi(list: SfiReading[]): number | null {
  return list.length ? list.reduce((s, r) => s + r.sfi, 0) / list.length : null;
}

// --- the forecast -----------------------------------------------------------

const files = import.meta.glob<string>("./voacap/data/*.dat", { eager: true, query: "?url", import: "default" });
const months = new Map<number, Promise<MonthData>>();

/** Coefficients for one month (1-12), served by the app itself. */
export function loadMonth(month: number): Promise<MonthData> {
  let loading = months.get(month);
  if (!loading) {
    const mm = String(month).padStart(2, "0");
    const get = async (name: string) => {
      const res = await fetch(files[`./voacap/data/${name}${mm}.dat`]);
      if (!res.ok) throw new Error(`Could not load ${name}${mm}.dat`);
      return res.arrayBuffer();
    };
    loading = Promise.all([get("Coeff"), get("FOF2CCIR")]).then(([a, b]) => parseMonthData(a, b));
    loading.catch(() => months.delete(month));
    months.set(month, loading);
  }
  return loading;
}

export interface ForecastInput {
  from: LatLon; // degrees
  to: LatLon;
  ssn: number;
  powerWatts: number;
  mode: ForecastMode;
  noise: ForecastNoise;
  /** Start of the first hour. */
  start: number;
}

export interface ForecastHour {
  time: number;
  muf: number;
  /** One per FORECAST_BANDS entry: share of days this month with a usable signal. */
  reliability: number[];
  /** One per FORECAST_BANDS entry: median signal to noise, dB in 1 Hz. */
  snr: number[];
}

export const radians = (p: LatLon) => ({ lat: (p.lat * Math.PI) / 180, lon: (p.lon * Math.PI) / 180 });

export async function forecast24h(input: ForecastInput, load = loadMonth): Promise<ForecastHour[]> {
  const hours: ForecastHour[] = [];
  for (let i = 0; i < 24; i++) {
    const time = input.start + i * 3_600_000;
    const date = new Date(time);
    const month = date.getUTCMonth() + 1;
    const result = predictCircuit({
      from: radians(input.from), to: radians(input.to), month, ssn: input.ssn, hour: date.getUTCHours(),
      powerWatts: input.powerWatts, requiredSnr: MODES[input.mode][1], noise: NOISE[input.noise][1],
    }, await load(month), FORECAST_BANDS.map(b => b[1]));
    hours.push({ time, muf: result.muf, reliability: result.freqs.map(f => f.reliability), snr: result.freqs.map(f => f.snr) });
  }
  return hours;
}
