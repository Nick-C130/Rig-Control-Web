// Coverage areas for the forecast map: the VOACAP median signal from the station
// to every point of a grid laid over the view, outlined at each mode's threshold.
import { contours } from "d3-contour";
import { LEVELS, NOISE, radians, type ForecastNoise } from "./forecast";
import { predictCircuit } from "./voacap/engine";
import type { MonthData } from "./voacap/maps";
import type { LatLon } from "./propagation";

/** Part of the world map, in its units: x = degrees east of the left edge, y = 90 - latitude. */
export interface View { x: number; y: number; w: number; h: number }

export interface CoverageInput {
  from: LatLon;
  ssn: number;
  powerWatts: number;
  noise: ForecastNoise;
  freq: number; // MHz
  /** Start of the hour. */
  time: number;
  view: View;
  /** Longitude in the middle of the whole world map. */
  centerLon: number;
}

export interface CoverageArea { id: string; color: string; path: string }

/** Grid spacing in degrees: finer when zoomed in, never more than about 2,600 points. */
export const gridStep = (view: View) => view.w / 72;

const NO_SIGNAL = -200;
const SLICE_MS = 30;

/**
 * Works through the grid in short slices so the page stays responsive.
 * Resolves to null if `cancelled` turns true first.
 */
export async function coverage(
  input: CoverageInput, data: MonthData, cancelled: () => boolean = () => false,
): Promise<CoverageArea[] | null> {
  const { view, centerLon } = input;
  const step = gridStep(view);
  const nx = Math.round(view.w / step), ny = Math.round(view.h / step);
  const date = new Date(input.time);
  const from = radians(input.from);
  const values = new Array<number>(nx * ny);
  let sliceStart = performance.now();
  for (let j = 0; j < ny; j++) {
    const lat = Math.max(-85, Math.min(85, 90 - (view.y + (j + 0.5) * step)));
    for (let i = 0; i < nx; i++) {
      const x = view.x + (i + 0.5) * step;
      const lon = ((((x - 180 + centerLon + 180) % 360) + 360) % 360) - 180;
      const snr = predictCircuit({
        from, to: radians({ lat, lon }), month: date.getUTCMonth() + 1, ssn: input.ssn,
        hour: date.getUTCHours(), powerWatts: input.powerWatts,
        requiredSnr: LEVELS[1].snr, noise: NOISE[input.noise][1],
      }, data, [input.freq]).freqs[0].snr;
      values[j * nx + i] = Number.isFinite(snr) ? snr : NO_SIGNAL;
      if (performance.now() - sliceStart > SLICE_MS) {
        await new Promise(resolve => setTimeout(resolve));
        if (cancelled()) return null;
        sliceStart = performance.now();
      }
    }
  }
  // d3-contour puts sample (i, j) at (i + 0.5, j + 0.5), which is where it was taken.
  const shapes = contours().size([nx, ny]).thresholds(LEVELS.map(l => l.snr))(values);
  const at = (p: number[]) => `${(view.x + p[0] * step).toFixed(2)} ${(view.y + p[1] * step).toFixed(2)}`;
  return LEVELS.flatMap(level => {
    const shape = shapes.find(s => s.value === level.snr);
    const path = shape?.coordinates
      .map(polygon => polygon.map(ring => `M${ring.map(at).join("L")}Z`).join("")).join("");
    return path ? [{ id: level.id, color: level.color, path }] : [];
  });
}
