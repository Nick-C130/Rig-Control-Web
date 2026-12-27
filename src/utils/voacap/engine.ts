// HF point-to-point prediction. A translation of DVOACAP's PathGeom, Sun,
// MagFld, LayrParm, IonoProf, MufCalc, Reflx, NoiseMdl and VoaCapEng units (see
// NOTICE.md). The names of the constants and the odd-looking branches follow the
// original on purpose: engine.test.ts holds the results to VOACAP's own output.

import {
  FourierMaps, HALF_PI, LAND_MASS, NORM_DECILE, RAD, TWO_PI, VarMap, YM_F2, round,
  type Distribution, type MonthData,
} from "./maps";

const EARTH_R = 6370;
const V_OF_L = 299.79246;
const DB_IN_NP = 4.34294;
const NP_IN_DB = 1 / DB_IN_NP;
const MAX_NON_POLE_LAT = 89.9 * RAD;
const MIN_NON_POLE_COSLAT = 1e-7;
const MAX_ELEV = 89.99 * RAD;
const JUST_BELOW_MAX_ELEV = 89.9 * RAD;
const km = (d: number) => d / EARTH_R;
const HTLOSS = 88;
const XNUZ = 63.07;
const HNU = 4.39;

/** 1-based, as in the original: element 0 is unused. */
const ANGLES = [0, 0, 0.5, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 34, 36,
  38, 40, 42, 44, 46, 48, 50, 52, 54, 56, 60, 65, 70, 75, 80, 85, 89.99].map(d => d * RAD);

const XT = [
  0.0387724175, 0.1160840707, 0.1926975807, 0.2681521850, 0.3419940908, 0.4137792043, 0.4830758017,
  0.5494671251, 0.6125538897, 0.6719566846, 0.7273182552, 0.7783056514, 0.8246122308, 0.8659595032,
  0.9020988070, 0.9328128083, 0.9579168192, 0.9772599500, 0.9907262387, 0.9982377097];
const WT = [
  0.0775059480, 0.0770398182, 0.0761103619, 0.0747231691, 0.0728865824, 0.0706116474, 0.0679120458,
  0.0648040135, 0.0613062425, 0.0574397691, 0.0532278470, 0.0486958076, 0.0438709082, 0.0387821680,
  0.0334601953, 0.0279370070, 0.0222458492, 0.0164210584, 0.0104982845, 0.0045212771];

const sign = (x: number) => (x >= 0 ? 1 : -1);
const sq = (x: number) => x * x;
const clamp1 = (x: number) => (Math.abs(x) > 1 ? sign(x) : x);
const toDb = (x: number) => 10 * Math.log10(x);
const fromDb = (x: number) => (x > 375 ? 3e37 : 10 ** (0.1 * x));

function cumulativeNormal(x: number): number {
  const y = Math.min(5, Math.abs(x));
  let r = 1 + y * (0.196854 + y * (0.115194 + y * (0.000344 + y * 0.019527)));
  r = r * r * r * r;
  r = 0.5 / r;
  return x > 0 ? 1 - r : r;
}

// --- geometry ---------------------------------------------------------------

export interface GeoPoint { lat: number; lon: number } // radians, east positive

const hopDistance = (elev: number, height: number) =>
  2 * (Math.acos(Math.cos(elev) * EARTH_R / (EARTH_R + height)) - elev);
const hopLength3D = (elev: number, hopDist: number, virtHeight: number) =>
  2 * (virtHeight + EARTH_R * (1 - Math.cos(0.5 * hopDist))) / Math.sin(0.5 * hopDist + elev);
const elevationAngle = (hopDist: number, height: number) =>
  Math.atan((Math.cos(0.5 * hopDist) - EARTH_R / (EARTH_R + height)) / Math.sin(0.5 * hopDist));
const sinOfIncidence = (elev: number, height: number) => EARTH_R * Math.cos(elev) / (EARTH_R + height);
const cosOfIncidence = (elev: number, height: number) =>
  Math.sqrt(Math.max(1e-6, 1 - sq(sinOfIncidence(elev, height))));

export class Path {
  readonly tx: GeoPoint;
  readonly rx: GeoPoint;
  readonly dist: number;
  private azimTR: number;
  private dLon: number;

  constructor(from: GeoPoint, to: GeoPoint) {
    const tx = { ...from };
    const rx = { ...to };
    const MIN = 0.03 * RAD;
    if (Math.max(Math.abs(rx.lat - tx.lat), Math.abs(rx.lon - tx.lon)) <= MIN) rx.lat -= sign(rx.lat) * MIN;
    if (Math.abs(rx.lat) > MAX_NON_POLE_LAT) rx.lon = 0;
    if (Math.abs(tx.lat) > MAX_NON_POLE_LAT) tx.lon = 0;
    let dLon = tx.lon - rx.lon;
    if (Math.abs(dLon) > Math.PI) dLon -= sign(dLon) * TWO_PI;
    const q = clamp1(Math.sin(tx.lat) * Math.sin(rx.lat) + Math.cos(tx.lat) * Math.cos(rx.lat) * Math.cos(dLon));
    this.dist = Math.max(0.000001, Math.acos(q));
    if (Math.cos(tx.lat) <= MIN_NON_POLE_COSLAT) {
      this.azimTR = tx.lat <= 0 ? 0 : Math.PI;
    } else {
      this.azimTR = Math.acos(clamp1((Math.sin(rx.lat) - Math.sin(tx.lat) * Math.cos(this.dist))
        / (Math.cos(tx.lat) * Math.sin(this.dist))));
    }
    if (dLon > 0) this.azimTR = TWO_PI - this.azimTR;
    this.tx = tx;
    this.rx = rx;
    this.dLon = dLon;
  }

  pointAt(d: number): GeoPoint {
    const { tx, rx } = this;
    if (Math.cos(tx.lat) < MIN_NON_POLE_COSLAT) {
      let lat = tx.lat - sign(tx.lat) * Math.abs(d);
      if (Math.abs(lat) > HALF_PI) lat = sign(lat) * HALF_PI;
      return { lat, lon: rx.lon };
    }
    const lat = HALF_PI - Math.acos(clamp1(Math.cos(d) * Math.sin(tx.lat)
      + Math.sin(d) * Math.cos(tx.lat) * Math.cos(this.azimTR)));
    if (Math.cos(lat) <= MIN_NON_POLE_COSLAT) return { lat, lon: tx.lon };
    let lon = Math.acos(clamp1((Math.cos(d) - Math.sin(lat) * Math.sin(tx.lat)) / (Math.cos(lat) * Math.cos(tx.lat))));
    if (d > Math.PI) lon = TWO_PI - lon;
    lon = tx.lon - sign(this.dLon) * Math.abs(lon);
    if (Math.abs(lon) > Math.PI) lon -= sign(lon) * TWO_PI;
    return { lat, lon };
  }
}

// --- sun and magnetic field -------------------------------------------------

const SUN_LAT = [
  [-23.05, -17.31], [-17.30, -7.89], [-7.88, 4.21], [4.26, 14.8], [14.84, 21.93], [21.93, 23.45],
  [23.15, 18.23], [18.20, 8.68], [8.55, -2.86], [-2.90, -14.16], [-14.20, -21.68], [-21.66, -23.45],
].map(pair => pair.map(d => d * RAD));

function zenithAngle(p: GeoPoint, utc: number, month: number): number {
  const [a, b] = SUN_LAT[month - 1];
  const sunLat = Math.abs(p.lat - a) > Math.abs(p.lat - b) ? a : b;
  const sunLon = Math.PI - utc * TWO_PI;
  return Math.acos(clamp1(Math.sin(p.lat) * Math.sin(sunLat)
    + Math.cos(p.lat) * Math.cos(sunLat) * Math.cos(p.lon - sunLon)));
}

function localTimeAt(utc: number, lon: number): number {
  const t = utc + 1 + lon / TWO_PI;
  const frac = t - Math.trunc(t);
  return frac < 1e-4 ? 1 : frac; // VOACAP's day runs from 1 h to 24 h
}

const CT = [
  [0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0],
  [0.33333333, 0, 0, 0, 0, 0, 0],
  [0.26666667, 0.2, 0, 0, 0, 0, 0],
  [0.25714286, 0.22857142, 0.14285714, 0, 0, 0, 0],
  [0.25396825, 0.23809523, 0.19047619, 0.11111111, 0, 0, 0],
  [0.25252525, 0.24242424, 0.21212121, 0.16161616, 0.09090909, 0, 0]];
const MAG_G = [
  [0, 0, 0, 0, 0, 0, 0],
  [0.304112, 0.021474, 0, 0, 0, 0, 0],
  [0.024035, -0.051253, -0.013381, 0, 0, 0, 0],
  [-0.031518, 0.062130, -0.024898, -0.006496, 0, 0, 0],
  [-0.041794, -0.045298, -0.021795, 0.007008, -0.002044, 0, 0],
  [0.016256, -0.034407, -0.019447, -0.000608, 0.002775, 0.000697, 0],
  [-0.019523, -0.004853, 0.003212, 0.021413, 0.001051, 0.000227, 0.001115]];
const MAG_H = [
  [0, 0, 0, 0, 0, 0, 0],
  [0, -0.057989, 0, 0, 0, 0, 0],
  [0, 0.033124, -0.001579, 0, 0, 0, 0],
  [0, 0.014870, -0.004075, 0.00021, 0, 0, 0],
  [0, -0.011825, 0.010006, 0.00043, 0.001385, 0, 0],
  [0, -0.000796, -0.002, 0.004597, 0.002421, -0.001218, 0],
  [0, -0.005758, -0.008735, -0.003406, -0.000118, -0.001116, -0.000325]];

function magneticField(loc: GeoPoint, eastLon: number) {
  let lat = loc.lat;
  let lon = eastLon;
  if (Math.abs(lat) > MAX_NON_POLE_LAT) {
    lat = sign(lat) * MAX_NON_POLE_LAT;
    lon = 0;
  }
  const c = Math.sin(lat);
  const s = Math.cos(lat);
  const ar = 6371200 / (6371200 + 300000);
  const p = Array.from({ length: 7 }, () => new Float64Array(7));
  const dp = Array.from({ length: 7 }, () => new Float64Array(7));
  p[0][0] = 1;
  let pwr = ar * ar;
  let x = 0, y = 0, z = 0;
  for (let n = 1; n <= 6; n++) {
    let sumZ = 0, sumY = 0, sumX = 0;
    for (let m = 0; m <= n; m++) {
      if (m === n) {
        p[n][n] = s * p[n - 1][n - 1];
        dp[n][n] = s * dp[n - 1][n - 1] + c * p[n - 1][n - 1];
      } else if (n === 1) {
        p[1][0] = c;
        dp[1][0] = -s;
      } else {
        p[n][m] = c * p[n - 1][m] - CT[n][m] * p[n - 2][m];
        dp[n][m] = c * dp[n - 1][m] - s * p[n - 1][m] - CT[n][m] * dp[n - 2][m];
      }
      const cos = Math.cos(m * lon), sin = Math.sin(m * lon);
      const temp = MAG_G[n][m] * cos + MAG_H[n][m] * sin;
      sumZ += p[n][m] * temp;
      sumY += dp[n][m] * temp;
      sumX += m * p[n][m] * (-MAG_G[n][m] * sin + MAG_H[n][m] * cos);
    }
    pwr *= ar;
    z -= pwr * (n + 1) * sumZ;
    y -= pwr * sumY;
    x += pwr * sumX;
  }
  x /= s;
  const pole = { lat: 79.5 * RAD, lon: -69 * RAD };
  const q = clamp1(Math.sin(pole.lat) * Math.sin(loc.lat)
    + Math.cos(pole.lat) * Math.cos(loc.lat) * Math.cos(loc.lon - pole.lon));
  const gob = Math.max(0.000001, Math.cos(loc.lat));
  return {
    magLat: HALF_PI - Math.acos(q),
    gyroFreq: 2.8 * Math.hypot(x, y, z),
    magDip: Math.atan(Math.atan(-z / Math.hypot(x, y)) / Math.sqrt(gob)),
  };
}

// --- layers at the control points -------------------------------------------

interface Layer { fo: number; hm: number; ym: number }
const E = 0, F1 = 1, F2 = 2;

interface ControlPoint {
  loc: GeoPoint; eastLon: number; localTime: number; zenAngle: number; zenMax: number;
  magLat: number; magDip: number; gyroFreq: number; gndSig: number; gndEps: number;
  e: Layer; f1: Layer; f2: Layer; f2M3: number; hpF2: number; rat: number;
}

function f2Retardation(p: ControlPoint): number {
  const DELZ = 2 * RAD;
  const fc = 0.834 * p.f2.fo;
  let fec = Math.max(1.1, fc / p.e.fo);
  let result = (fec * Math.log((fec + 1) / (fec - 1)) - 2) * p.e.ym;
  if (p.f1.fo > 0) {
    fec = Math.max(1.1, fc / p.f1.fo);
    fec = fec * Math.log((fec + 1) / (fec - 1));
    const zn = p.zenMax - DELZ;
    let rft: number;
    if (p.zenAngle <= zn) {
      rft = 0.5 * p.f1.ym * (fec - 2);
    } else {
      // Near the day/night line: force F1 up into F2.
      const sz = (p.zenAngle - zn) / DELZ;
      const hn = 165 + 0.6428 / RAD * zn;
      const yn = hn * p.f1.ym / p.f1.hm;
      rft = 0.5 * yn * (fec - 2) * (1 - sz);
      const hm = p.hpF2 - result;
      const ym = hm / p.rat;
      let dh = hm - ym - (hn - yn);
      if (dh > 0) {
        dh *= 1 - sz;
        p.f1.hm = hm - ym - dh + p.f1.ym;
        if (p.f1.fo > fc) {
          const y1Max = yn + (ym - yn) * (p.f1.fo / p.f2.fo - 0.834) / 0.166;
          p.f1.ym = yn + (y1Max - yn) * sz;
          p.f1.hm = hm - ym - dh + p.f1.ym;
        }
      }
    }
    result += rft;
  }
  return result;
}

function controlPoint(loc: GeoPoint, utc: number, month: number, map: FourierMaps): ControlPoint {
  const eastLon = loc.lon >= 0 ? loc.lon : TWO_PI + loc.lon;
  const land = map.fixedMap(LAND_MASS, loc.lat, eastLon) >= 0;
  const p: ControlPoint = {
    loc, eastLon, ...magneticField(loc, eastLon),
    gndSig: land ? 0.001 : 5, gndEps: land ? 4 : 80,
    zenAngle: zenithAngle(loc, utc, month), localTime: localTimeAt(utc, loc.lon), zenMax: 0,
    e: { fo: 0, hm: 110, ym: 110 / 5.5 }, f1: { fo: 0, hm: 0, ym: 0 }, f2: { fo: 0, hm: 0, ym: 0 },
    f2M3: 0, hpF2: 0, rat: 0,
  };
  const cosLat = Math.cos(loc.lat);
  let foE = map.varMap(VarMap.Er, loc.lat, eastLon, cosLat);
  if (foE < 0.36) foE = 0.36 * Math.sqrt(1 + 0.0098 * map.ssn);
  p.e.fo = foE;
  p.zenMax = map.zenMax(p.magDip);
  if (p.zenAngle <= p.zenMax) {
    p.f1.fo = map.foF1(p.zenAngle);
    p.f1.hm = 165 + 0.6428 / RAD * p.zenAngle;
    p.f1.ym = p.f1.hm / 4;
  }
  const gm = Math.abs(p.magLat) - 0.25 * Math.PI;
  const z = p.zenAngle * sign(p.localTime - 0.5) + Math.PI;
  p.rat = Math.max(2, map.fixedMap(YM_F2, gm, z));
  p.f2M3 = map.varMap(VarMap.Fm3, p.magDip, eastLon, cosLat);
  p.hpF2 = 1490 / p.f2M3 - 176;
  p.f2.fo = map.varMap(VarMap.F2, p.magDip, eastLon, cosLat) + 0.5 * p.gyroFreq;
  p.f1.fo = Math.min(p.f1.fo, p.f2.fo - 0.2);
  p.f2.hm = p.hpF2 - f2Retardation(p);
  p.f2.ym = p.f2.hm / p.rat;
  // Sporadic E is left out: this translation does not add its obscuration loss either.
  return p;
}

// --- the ionosphere at one place --------------------------------------------

const HM_D = 70, HM_E = 110, YM_E = 20;
const BOT_E = HM_E - 0.85 * YM_E;
const TOP_E = HM_E + YM_E;
const FNX = 1 - 0.85 * 0.85;
const ALP = 2 * (HM_E - BOT_E) / (FNX * YM_E * YM_E);

interface Reflection { elevation: number; trueHeight: number; virtHeight: number; vertFreq: number; devLoss: number }
const reflection = (): Reflection => ({ elevation: 0, trueHeight: 0, virtHeight: 0, vertFreq: 0, devLoss: 0 });

interface MufInfo { ref: Reflection; hops: number; fot: number; hpf: number; muf: number; sigLo: number; sigHi: number }

interface Signal {
  delay: number; mufDay: number; totalLoss: number; power10: number; power90: number;
  power: number; snr: number; snr10: number; snr90: number; reliability: number;
}
const signal = (): Signal => ({
  delay: 0, mufDay: 0, totalLoss: 0, power10: 0, power90: 0, power: 0, snr: 0, snr10: 0, snr90: 0, reliability: 0,
});

interface Mode {
  ref: Reflection; sig: Signal; hopDist: number; hops: number; layer: number;
  absorptionLoss: number; deviationTerm: number; groundLoss: number;
}
const newMode = (layer = F2): Mode => ({
  ref: reflection(), sig: signal(), hopDist: 0, hops: 0, layer, absorptionLoss: 0, deviationTerm: 0, groundLoss: 0,
});

function interpolate(arr: Float64Array, start: number, end: number): void {
  const dif = (arr[end] - arr[start]) / (end - start);
  for (let h = start + 1; h < end; h++) arr[h] = arr[h - 1] + dif;
}

/** Index in a 1-based table whose values bracket x. */
function indexOf(x: number, arr: Float64Array): number {
  const high = arr.length - 1;
  if (x <= arr[1]) return 1;
  for (let f = 1; f < high; f++) {
    if (arr[f] === x || sign(x - arr[f]) !== sign(x - arr[f + 1])) return f;
  }
  return high;
}

function interpolateTable(x: number, ax: Float64Array, ay: Float64Array): number {
  if (x <= ax[1]) return ay[1];
  const i = indexOf(x, ax);
  if (i === ax.length - 1 || x === ax[i]) return ay[i];
  const r = (x - ax[i]) / (ax[i + 1] - ax[i]);
  return ay[i] * (1 - r) + ay[i + 1] * r;
}

function martynCorrection(ref: Reflection): number {
  const dh = (ref.virtHeight - ref.trueHeight) / EARTH_R;
  return dh * (ref.trueHeight + 2 * (EARTH_R + ref.trueHeight) * dh);
}

class Profile {
  e: Layer; f1: Layer; f2: Layer;
  lat = 0; magLat = 0; localTimeE = 0; localTimeF2 = 0; gyroFreq = 0;
  absorptionIndex = 0;
  private fcE = 0; private fcVbot = 0; private fcVtop = 0; private fcF1 = 0; private fcF2 = 0;
  private botV = 0; private topV = 0; private botF1 = 0; private topF1 = 0; private botF2 = 0;
  private slopeV = 0; private slopeF1 = 0; private linearF1 = false;
  private mhz = NaN; private trueH = 0;
  private densHeight: Float64Array | null = null;
  private density = new Float64Array(51);
  igramFreq = new Float64Array(31);
  igramTrue = new Float64Array(31);
  igramVirt = new Float64Array(31);
  private hasIonogram = false;
  devLoss: Float64Array | null = null;
  oblique: Int32Array[] | null = null;

  constructor(e: Layer, f1: Layer, f2: Layer) {
    this.e = { ...e };
    this.f1 = { ...f1 };
    this.f2 = { ...f2 };
  }

  layer(i: number): Layer {
    return i === E ? this.e : i === F1 ? this.f1 : this.f2;
  }

  computeDensityProfile(): void {
    if (this.densHeight) return;
    this.analyzeLayers();
    this.populateHeights();
    this.populateDensities();
  }

  private analyzeLayers(): void {
    const { e, f1, f2 } = this;
    const XLOW = 0.8516;
    const xUp = 0.98 * e.fo / f2.fo;
    this.botV = HM_E + YM_E * Math.sqrt(1 - XLOW * XLOW);
    this.botF2 = f2.hm - f2.ym;
    this.fcE = e.fo * e.fo;
    this.fcF2 = f2.fo * f2.fo;
    this.topV = this.botF2 + f2.ym * (1 - Math.sqrt(1 - xUp * xUp));
    this.fcVtop = xUp * xUp * this.fcF2;
    this.fcVbot = XLOW * XLOW * this.fcE;
    this.slopeV = this.topV > this.botV ? (this.fcVtop - this.fcVbot) / (this.topV - this.botV) : 0;
    if (f1.fo <= 0) return;
    this.fcF1 = f1.fo * f1.fo;
    this.botF1 = f1.hm - f1.ym;
    this.topF1 = f1.hm + f1.ym;
    // Height of F2 at the F1 critical frequency
    const htw = this.botF2 + f2.ym * (1 - Math.sqrt(1 - this.fcF1 / this.fcF2));
    if (htw > f1.hm + 0.001) {
      this.linearF1 = false;
      f1.ym = Math.min(f1.ym, f1.hm - HM_E + 1);
      return;
    }
    let ys = Math.max(1, htw - this.botF1);
    this.slopeF1 = this.fcF1 / ys;
    f1.hm = htw;
    f1.ym = ys;
    if (this.botF2 < this.botF1) {
      this.linearF1 = false;
      f1.ym = f1.hm - Math.max(this.botF2, HM_E - 1);
      return;
    }
    this.linearF1 = true;
    const yb = (f1.hm - HM_E) / Math.max(0.17, 1 - sq(e.fo / f1.fo));
    if (ys >= yb) {
      ys = yb;
      f1.ym = ys;
      this.slopeF1 = this.fcF1 / ys;
      this.botF1 = HM_E;
    }
    this.topF1 = htw;
  }

  private populateHeights(): void {
    const { f1, f2 } = this;
    const h = new Float64Array(51);
    const dif = Math.max(0, 0.25 * (BOT_E - HM_D));
    h[1] = HM_D;
    h[2] = h[1] + dif;
    h[4] = BOT_E - Math.min(1, dif);
    h[3] = 0.5 * (h[2] + h[4]);
    h[5] = BOT_E;
    h[11] = HM_E;
    interpolate(h, 5, 11);
    h[17] = HM_E + YM_E;
    interpolate(h, 11, 17);
    h[11] = 0.5 * (h[10] + h[12]);
    h[50] = f2.hm;
    if (f1.fo === 0 || f2.hm - f2.ym <= f1.hm - f1.ym + 0.00001) {
      h[18] = f2.hm - f2.ym;
      interpolate(h, 18, 50);
    } else {
      h[18] = Math.max(h[17] + 1, f1.hm - f1.ym);
      h[28] = f1.hm;
      interpolate(h, 18, 28);
      interpolate(h, 28, 50);
    }
    this.densHeight = h;
  }

  private populateDensities(): void {
    const { f1, f2 } = this;
    const fsq = FNX * Math.exp(-ALP * (BOT_E - HM_D));
    this.botF1 = f1.fo > 0 ? Math.max(HM_E, f1.hm - f1.ym) : 0;
    for (let i = 1; i <= 50; i++) {
      const height = this.densHeight![i];
      let max = 0;
      if (height > this.botV && height < this.topV) max = Math.max(max, this.fcVtop + this.slopeV * (height - this.topV));
      if (height < BOT_E) max = Math.max(max, this.fcE * fsq * Math.exp(ALP * (height - HM_D)));
      else if (height <= TOP_E) max = Math.max(max, this.fcE * (1 - sq((height - HM_E) / YM_E)));
      if (f1.fo > 0 && height >= this.botF1 && height <= this.topF1) {
        max = Math.max(max, this.linearF1
          ? this.slopeF1 * (height - (f1.hm - f1.ym))
          : this.fcF1 * (1 - sq((height - f1.hm) / f1.ym)));
      }
      if (height >= this.botF2) max = Math.max(max, this.fcF2 * (1 - sq((height - f2.hm) / f2.ym)));
      this.density[i] = max;
    }
  }

  private densityToHeight(dens: number): number {
    const d = this.density, h = this.densHeight!;
    if (dens <= d[1]) return h[1];
    for (let i = 2; i <= 50; i++) {
      if (dens <= d[i]) {
        const r = (dens - d[i - 1]) / (d[i] - d[i - 1]);
        return h[i - 1] * (1 - r) + h[i] * r;
      }
    }
    return h[50];
  }

  private heightToDensity(height: number): number {
    const d = this.density, h = this.densHeight!;
    if (height <= h[1]) return d[1];
    if (height >= h[50]) return d[50];
    for (let i = 2; i <= 50; i++) {
      if (height <= h[i]) {
        const r = (height - h[i - 1]) / (h[i] - h[i - 1]);
        return d[i - 1] * (1 - r) + d[i] * r;
      }
    }
    return d[1];
  }

  trueHeight(mhz: number): number {
    this.mhz = mhz;
    this.trueH = this.densityToHeight(mhz * mhz);
    return this.trueH;
  }

  virtualHeight(mhz: number): number {
    if (mhz !== this.mhz) this.trueHeight(mhz);
    const base = this.densHeight![1];
    const ht = this.trueH - base;
    const dens = mhz * mhz;
    let sum = 0;
    const mu = (y: number) => 1 / Math.sqrt(1 - Math.min(0.9999, this.heightToDensity(y) / dens));
    for (let i = 0; i < XT.length; i++) {
      sum += WT[i] * (mu(base + ht * (1 - 0.5 * (1 - XT[i]))) + mu(base + ht * (1 - 0.5 * (1 + XT[i]))));
    }
    return base + ht * 0.5 * sum;
  }

  computeIonogram(): void {
    if (this.hasIonogram) return;
    this.computeDensityProfile();
    const f = this.igramFreq, { e, f1, f2 } = this;
    f[1] = 0.01;
    f[4] = e.fo * Math.sqrt(FNX);
    interpolate(f, 1, 4);
    f[9] = 0.957 * e.fo;
    f[10] = 0.99 * e.fo;
    interpolate(f, 4, 9);
    f[11] = 1.05 * e.fo;
    f[30] = 0.99 * f2.fo;
    f[29] = 0.98 * f2.fo;
    f[28] = 0.96 * f2.fo;
    f[27] = 0.92 * f2.fo;
    if (f1.fo > 0) {
      f[20] = 0.99 * f1.fo;
      interpolate(f, 11, 20);
      f[21] = 1.01 * f1.fo;
      interpolate(f, 21, 27);
    } else {
      interpolate(f, 11, 27);
    }
    for (let i = 1; i <= 30; i++) {
      this.igramTrue[i] = this.trueHeight(f[i]);
      this.igramVirt[i] = this.virtualHeight(f[i]);
    }
    this.hasIonogram = true;
  }

  computeObliqueFreqs(angleCount: number): void {
    if (this.oblique) return;
    this.oblique = [new Int32Array(31)];
    for (let a = 1; a <= angleCount; a++) {
      const row = new Int32Array(31);
      const rCos = EARTH_R * Math.cos(ANGLES[a]);
      for (let h = 1; h <= 30; h++) {
        row[h] = Math.trunc(1000 * this.igramFreq[h] / Math.sqrt(1 - sq(rCos / (EARTH_R + this.igramTrue[h]))));
      }
      this.oblique.push(row);
    }
  }

  computeDeviativeLoss(mufs: MufInfo[]): void {
    if (this.devLoss) return;
    const loss = new Float64Array(31);
    const t = this.igramTrue, v = this.igramVirt;
    let a = 0.2, hz = HM_E - YM_E, cf = 0;
    let hm = mufs[E].ref.virtHeight - mufs[E].ref.trueHeight;
    const set = (h: number, ym: number, floor = 0.05) => {
      cf = a * Math.exp(Math.max(-10, -2 * (t[h] - hz) / ym));
      if (floor > 0) cf = Math.max(floor, cf);
      loss[h] = Math.max(0, cf * (v[h] - t[h] - hm));
    };
    for (let h = 1; h <= 10; h++) if (t[h] > mufs[E].ref.trueHeight) set(h, YM_E, 0);
    // The cusp into the next layer up, then that layer's own loss.
    const cusp = (from: number, ym: number) => {
      a = cf;
      hz = t[from];
      hm = v[from + 2] - t[from + 2];
      set(from, ym);
      set(from + 1, ym);
      loss[from + 2] = 0;
    };
    const body = (from: number, to: number, layer: number, ym: number, floor?: number) => {
      a = 0.1;
      hm = mufs[layer].ref.virtHeight - mufs[layer].ref.trueHeight;
      for (let h = from; h <= to; h++) if (t[h] > mufs[layer].ref.trueHeight) set(h, ym, floor);
    };
    if (this.f1.fo > 0) {
      cusp(11, this.f1.ym);
      body(14, 20, F1, this.f1.ym);
      cusp(21, this.f2.ym);
      body(24, 30, F2, this.f2.ym);
    } else {
      cusp(11, this.f2.ym);
      body(14, 30, F2, this.f2.ym, 0.5);
    }
    this.devLoss = loss;
  }

  penetrationAngles(mhz: number): [number, number, number] {
    const t = this.igramTrue, f = this.igramFreq;
    const elev = (height: number, frat: number) => {
      const r = (EARTH_R + height) * Math.sqrt(1 - frat) / EARTH_R;
      return r > 0.999999 ? 0 : Math.acos(r);
    };
    let frat = sq(f[10] / mhz);
    if (!(frat < 0.9999)) return [JUST_BELOW_MAX_ELEV, HALF_PI, HALF_PI];
    const eAngle = elev(t[10], frat);
    let f1Angle = eAngle;
    if (this.f1.fo > 0) {
      frat = sq(f[20] / mhz);
      if (!(frat < 0.9999)) return [eAngle, 89.9 * RAD, 90 * RAD];
      f1Angle = elev(t[20], frat);
    }
    if (mhz <= f[30] + 0.0001) return [eAngle, f1Angle, MAX_NON_POLE_LAT];
    const x = (i: number) => (EARTH_R + t[i]) * Math.sqrt(1 - sq(f[i] / mhz));
    const xm = Math.max(x(28), x(29), x(30)) / EARTH_R;
    return [eAngle, f1Angle, xm > 0.999999 ? 0 : Math.acos(xm)];
  }

  /** Fills a mode's reflection from the ionogram, between idx and idx+1 when frac is set. */
  fill(ref: Reflection, idx: number, frac = 0): void {
    const at = (a: Float64Array) => (frac === 0 ? a[idx] : a[idx] * (1 - frac) + a[idx + 1] * frac);
    ref.trueHeight = at(this.igramTrue);
    ref.virtHeight = at(this.igramVirt);
    ref.vertFreq = at(this.igramFreq);
    ref.devLoss = at(this.devLoss!);
  }
}

// --- circuit MUF ------------------------------------------------------------

function selectProfile(p: Profile[]): Profile {
  if (p.length === 1) return p[0];
  if (p.length === 2) return p[0].e.fo <= p[1].e.fo ? p[0] : p[1];
  if (Math.abs(p[0].f2.fo - p[2].f2.fo) > 0.01) return p[0].f2.fo <= p[2].f2.fo ? p[0] : p[2];
  return p[0].e.fo <= p[2].e.fo ? p[0] : p[2];
}

/** Probability that a MUF with this median and spread is above the frequency. */
function mufProbability(freq: number, modeMuf: number, median: number, sigLo: number, sigHi: number): number {
  const z = freq - modeMuf;
  if (median <= 0) return z <= 0 ? 1 : 0;
  return 1 - cumulativeNormal(z / Math.max(0.001, modeMuf * (z <= 0 ? sigLo : sigHi) / median));
}

interface CircuitMuf { info: MufInfo[]; muf: number; layer: number }

function circuitMuf(profiles: Profile[], dist: number, minAngle: number, map: FourierMaps): CircuitMuf {
  const profile = selectProfile(profiles);
  profile.computeDensityProfile();

  const estimate = (vertFreq: number) => {
    const ref = reflection();
    ref.vertFreq = vertFreq;
    ref.trueHeight = profile.trueHeight(vertFreq);
    ref.virtHeight = profile.virtualHeight(vertFreq);
    const hops = 1 + Math.trunc(dist / hopDistance(minAngle, ref.virtHeight));
    const hopDist = dist / hops;
    ref.elevation = elevationAngle(hopDist, ref.virtHeight);
    const sinI2 = sq(sinOfIncidence(ref.elevation, ref.trueHeight));
    return { info: { ref, hops, muf: vertFreq / Math.sqrt(1 - sinI2), fot: 0, hpf: 0, sigLo: 0, sigHi: 0 }, hopDist, sinI2 };
  };

  // Corrects the virtual height (Martyn's theorem), at most four times.
  const refine = (first: ReturnType<typeof estimate>, layerFo: number): MufInfo => {
    const { info, hopDist } = first;
    let { sinI2 } = first;
    const origHeight = info.ref.virtHeight;
    const corr0 = martynCorrection(info.ref);
    for (let i = 0; i < 4; i++) {
      const prev = info.muf;
      info.ref.virtHeight = origHeight + corr0 * sq(prev / layerFo) * sinI2;
      info.ref.elevation = elevationAngle(hopDist, info.ref.virtHeight);
      sinI2 = sq(sinOfIncidence(info.ref.elevation, info.ref.trueHeight));
      info.muf = info.ref.vertFreq / Math.sqrt(1 - sinI2);
      if (Math.abs(info.muf - prev) <= 0.1) break;
    }
    return info;
  };

  const deciles = (m: MufInfo, sigLo: number, sigHi: number): MufInfo =>
    ({ ...m, sigLo, sigHi, fot: m.muf - NORM_DECILE * sigLo, hpf: m.muf + NORM_DECILE * sigHi });

  const e = estimate(profile.e.fo / Math.sqrt(1 + 0.5 * YM_E / HM_E)).info;
  const info: MufInfo[] = [];
  info[E] = deciles(e, Math.max(0.01, 0.1 * e.muf), Math.max(0.01, 0.1 * e.muf));

  const xt = 1 / Math.sqrt(1 + 0.5 * profile.f2.ym / profile.f2.hm);
  let vert = profile.f2.fo * xt;
  if (dist < km(2000)) vert *= 1 + (1 / xt - 1) * Math.exp(-9.5 * dist / km(2000));
  const f2 = refine(estimate(vert), profile.f2.fo);
  info[F2] = deciles(f2,
    Math.max(0.01, map.f2Deviation(f2.muf, profile.lat, profile.localTimeF2, false)),
    Math.max(0.01, map.f2Deviation(f2.muf, profile.lat, profile.localTimeF2, true)));

  if (profile.f1.fo === 0) {
    info[F1] = { ...info[E], ref: { ...info[E].ref } };
  } else {
    const f1 = refine(estimate(profile.f1.fo / Math.sqrt(1 + 0.5 * profile.f1.ym / profile.f1.hm)), profile.f1.fo);
    info[F1] = deciles(f1, Math.max(0.01, 0.1 * f1.muf), Math.max(0.01, 0.1 * f1.muf));
  }

  const muf = Math.max(info[E].muf, info[F1].muf, info[F2].muf);
  const layer = info[E].muf >= muf ? E : info[F1].muf >= muf ? F1 : F2;
  return { info, muf, layer };
}

// --- rays for one frequency -------------------------------------------------

const MAX_MODES = 6;
const MAX_REFL = 45;

class Reflectrix {
  refl: Mode[] = [];
  modes: Mode[] = [];
  skipDistance = 2147483647;
  maxDistance = 0;
  readonly profile: Profile;
  readonly mhz: number;
  private khz: number;
  private minAngle: number;
  private angle = 0;
  private lowH = 0;
  private highH = 0;
  private htIdx = 0;
  private done = false;

  constructor(minAngle: number, mhz: number, profile: Profile) {
    this.minAngle = minAngle;
    this.mhz = mhz;
    this.khz = Math.trunc(mhz * 1000);
    this.profile = profile;
    const pen = profile.penetrationAngles(mhz);
    this.searchLayer(E, pen[E]);
    if (!this.done && profile.f1.fo > 0) this.searchLayer(F1, pen[F1]);
    if (!this.done) this.searchLayer(F2, pen[F2]);
  }

  private searchLayer(layer: number, penAngle: number): void {
    this.lowH = this.highH + 1;
    this.highH = [10, 20, 30][layer];
    this.htIdx = this.lowH;
    if (penAngle <= 0) { this.done = false; return; }
    if (penAngle > MAX_ELEV) { this.done = true; return; }
    const oblique = this.profile.oblique!;
    for (;;) {
      this.angle++;
      if (this.angle > oblique.length - 1) { this.done = true; return; }
      if (ANGLES[this.angle] >= penAngle) { this.addCusp(layer, penAngle); return; }
      const row = oblique[this.angle];
      for (;;) {
        if (row[this.lowH] >= this.khz) { this.addExact(layer); break; }
        if (this.htIdx >= this.highH) break;
        if (this.khz === row[this.htIdx]) { this.addExact(layer); break; }
        if (this.khz > row[this.htIdx] && this.khz <= row[this.htIdx + 1]) {
          const r = (this.khz - row[this.htIdx]) / Math.max(1, row[this.htIdx + 1] - row[this.htIdx]);
          this.add(layer, ANGLES[this.angle], this.htIdx, r);
          break;
        }
        this.htIdx++;
      }
      if (this.done) return;
    }
  }

  private addExact(layer: number): void {
    this.add(layer, ANGLES[this.angle], this.htIdx);
  }

  private addCusp(layer: number, penAngle: number): void {
    this.angle--;
    this.add(layer, penAngle, this.highH);
    this.done = this.done || layer === F2 || penAngle >= MAX_NON_POLE_LAT;
    if (this.done) return;
    this.add(this.profile.f1.fo > 0 ? layer + 1 : F2, penAngle + 0.001 * RAD, this.highH + 1);
  }

  private add(layer: number, elevation: number, idx: number, frac = 0): void {
    const mode = newMode(layer);
    this.profile.fill(mode.ref, idx, frac);
    mode.ref.elevation = elevation;
    const ref = mode.ref;
    ref.virtHeight += sq(this.mhz / this.profile.f2.fo) * (1 - sq(ref.vertFreq / this.mhz)) * martynCorrection(ref);
    mode.hopDist = hopDistance(ref.elevation, ref.virtHeight);
    if (mode.hopDist < this.skipDistance) this.skipDistance = mode.hopDist;
    if (mode.hopDist >= this.maxDistance && ref.elevation >= this.minAngle) this.maxDistance = mode.hopDist;
    this.refl.push(mode);
    this.done = this.refl.length >= MAX_REFL;
  }

  findModes(hopDist: number, hops: number): void {
    this.modes = [];
    if (hopDist >= this.maxDistance) return;
    const refl = this.refl;
    const tiny = 0.001 / EARTH_R;
    const exact = (i: number) => {
      if (refl[i].ref.elevation >= this.minAngle) {
        this.modes.push({ ...refl[i], ref: { ...refl[i].ref }, sig: signal(), hopDist, hops });
      }
    };
    const interp = (i: number) => {
      const a = refl[i], b = refl[i + 1];
      const r = (hopDist - a.hopDist) / (b.hopDist - a.hopDist);
      const mix = (k: "trueHeight" | "virtHeight" | "devLoss") => a.ref[k] * (1 - r) + b.ref[k] * r;
      const mode = newMode(a.layer);
      Object.assign(mode, { hopDist, hops });
      mode.ref.trueHeight = mix("trueHeight");
      mode.ref.virtHeight = mix("virtHeight");
      mode.ref.devLoss = mix("devLoss");
      mode.ref.elevation = elevationAngle(hopDist, mode.ref.virtHeight);
      mode.ref.vertFreq = this.mhz * cosOfIncidence(mode.ref.elevation, mode.ref.trueHeight);
      if (mode.ref.elevation >= this.minAngle) this.modes.push(mode);
    };
    let r = -1;
    do {
      r++;
      if (r >= refl.length - 1) break;
      const a = refl[r].hopDist, b = refl[r + 1].hopDist;
      if (a === b) {
        if (Math.abs(hopDist - a) > tiny) exact(r);
        continue;
      }
      if (a < b ? hopDist < a || hopDist > b : hopDist > a || hopDist < b) {
        if (hopDist !== a && hopDist !== b) continue;
      }
      if (hopDist === a) exact(r);
      else if (hopDist === b) exact(++r);
      else if (Math.abs(b - a) <= tiny) exact(r);
      else interp(r);
    } while (this.modes.length < MAX_MODES);
  }

  addOverTheMufAndVertical(hopDist: number, hops: number, muf: CircuitMuf): void {
    const layers = new Set(this.modes.map(m => m.layer));
    // Very short paths: the zero-distance mode may not be in the reflectrix.
    if (muf.info[muf.layer].ref.elevation > JUST_BELOW_MAX_ELEV) { this.addVertical(hopDist, hops); return; }
    const skip = (l: number) => layers.has(l) || (l === F1 && this.profile.f1.fo <= 0);
    const push = (layer: number, ref: Reflection) => {
      const mode = newMode(layer);
      Object.assign(mode, { ref: { ...ref }, hopDist, hops });
      this.modes.push(mode);
      layers.add(layer);
    };
    for (let l = E; l <= F2; l++) {
      if (this.modes.length >= MAX_MODES - 1) break;
      if (skip(l)) continue;
      if (this.mhz + 0.4001 >= muf.info[l].muf && hops === muf.info[l].hops) push(l, muf.info[l].ref);
    }
    if (muf.info[muf.layer].hops === hops) {
      if (this.modes.length === 0) this.addVertical(hopDist, hops);
      return;
    }
    // Above the MUF for this number of hops
    for (let l = E; l <= F2; l++) {
      if (this.modes.length >= MAX_MODES - 1) break;
      if (skip(l) || hops < muf.info[l].hops) continue;
      const ref = { ...muf.info[l].ref };
      ref.virtHeight = interpolateTable(ref.vertFreq, this.profile.igramFreq, this.profile.igramVirt);
      ref.elevation = elevationAngle(hopDist, ref.virtHeight);
      let modeMuf = ref.vertFreq / cosOfIncidence(ref.elevation, ref.trueHeight);
      ref.virtHeight += sq(modeMuf / this.profile.layer(l).fo)
        * sq(sinOfIncidence(ref.elevation, ref.trueHeight)) * martynCorrection(ref);
      ref.elevation = elevationAngle(hopDist, ref.virtHeight);
      modeMuf = ref.vertFreq / cosOfIncidence(ref.elevation, ref.trueHeight);
      if (modeMuf > this.mhz + 0.4001) continue;
      push(l, ref);
    }
  }

  private addVertical(hopDist: number, hops: number): void {
    const p = this.profile;
    const freq = this.mhz - 0.001;
    const idx = indexOf(freq, p.igramFreq);
    let r = 0;
    if (freq !== p.igramFreq[idx]) {
      if (idx === p.igramFreq.length - 1) return;
      r = (freq - p.igramFreq[idx]) / (p.igramFreq[idx + 1] - p.igramFreq[idx]);
    }
    const mode = newMode();
    p.fill(mode.ref, idx, r);
    mode.ref.elevation = HALF_PI;
    Object.assign(mode, { hopDist, hops });
    for (let l = E; l <= F2; l++) {
      if (mode.ref.trueHeight < p.layer(l).hm) { mode.layer = l; break; }
    }
    this.modes.push(mode);
  }
}

// --- noise at the receiver --------------------------------------------------

class Noise {
  private t1: number;
  private t2: number;
  private dt: number;
  private ns1: number;
  private ns2: number;
  private lat: number;
  combined: Distribution = { value: { mdn: 0, lo: 0, hi: 0 }, error: { mdn: 0, lo: 0, hi: 0 } };
  private map: FourierMaps;
  private manMade: number;

  constructor(map: FourierMaps, rx: GeoPoint, localTime: number, manMadeNoiseAt3MHz: number) {
    this.map = map;
    this.manMade = manMadeNoiseAt3MHz;
    const hours = 24 * localTime;
    const eastLon = rx.lon >= 0 ? rx.lon : TWO_PI + rx.lon;
    this.lat = rx.lat;
    this.t1 = hours < 22 ? Math.trunc(hours / 4) : 5;
    this.dt = (hours - (4 * this.t1 + 2)) * 0.25;
    this.t2 = this.dt < 0 ? this.t1 - 1 : this.dt > 0 ? this.t1 + 1 : this.t1;
    if (this.t2 < 0) this.t2 = 5;
    else if (this.t2 > 5) this.t2 = 0;
    this.ns1 = map.fixedMap(this.t1, this.lat, eastLon);
    this.ns2 = map.fixedMap(this.t2, this.lat, eastLon);
  }

  private atFreq(idx: number, freq: number, noise1MHz: number): Distribution {
    const map = this.map;
    if (this.lat < 0) idx += 6;
    let pz = map.fam(idx, 0, -0.75);
    let px = map.fam(idx, 1, -0.75);
    const base = noise1MHz * (2 - pz) - px;
    const u = (8 * 2 ** Math.log10(freq) - 11) / 4;
    pz = map.fam(idx, 0, u);
    px = map.fam(idx, 1, u);
    const x = Math.log10(Math.min(20, freq));
    return {
      value: { mdn: base * pz + px, hi: map.dud(0, idx, x), lo: map.dud(1, idx, x) },
      error: { hi: map.dud(2, idx, x), lo: map.dud(3, idx, x), mdn: map.dud(4, idx, Math.min(1, x)) },
    };
  }

  compute(freq: number, foF2: number): void {
    const d1 = this.atFreq(this.t1, freq, this.ns1);
    const d2 = this.atFreq(this.t2, freq, this.ns2);
    const r = Math.abs(this.dt);
    const lerp = (a: number, b: number) => a * (1 - r) + b * r;
    const atm: Distribution = {
      value: { mdn: lerp(d1.value.mdn, d2.value.mdn), lo: lerp(d1.value.lo, d2.value.lo), hi: lerp(d1.value.hi, d2.value.hi) },
      error: { mdn: lerp(d1.error.mdn, d2.error.mdn), lo: lerp(d1.error.lo, d2.error.lo), hi: lerp(d1.error.hi, d2.error.hi) },
    };
    const gal: Distribution = { value: { mdn: 0, lo: 2, hi: 2 }, error: { mdn: 0.5, lo: 0.2, hi: 0.2 } };
    const man: Distribution = {
      value: { mdn: 204 - this.manMade + 13.22 - 27.7 * Math.log10(freq), lo: 6, hi: 9.7 },
      error: { mdn: 5.4, lo: 1.5, hi: 1.5 },
    };
    const penetrates = freq > foF2; // galactic noise only gets through above foF2
    if (penetrates) gal.value.mdn = 52 - 23 * Math.log10(freq);

    const moments = (d: Distribution) => {
      const au = Math.exp(sq(d.value.hi / 7.87384) + d.value.mdn * NP_IN_DB);
      const al = Math.exp(sq(d.value.lo / 7.87384) + d.value.mdn * NP_IN_DB);
      return {
        au, al,
        vu: au * au * (Math.exp(sq(d.value.hi) / 30.99872) - 1),
        vl: al * al * (Math.exp(sq(d.value.lo) / 30.99872) - 1),
      };
    };
    const parts = [moments(atm), ...(penetrates ? [moments(gal)] : []), moments(man)];
    const sum = parts.reduce((s, p) => ({ au: s.au + p.au, al: s.al + p.al, vu: s.vu + p.vu, vl: s.vl + p.vl }));

    for (const d of [atm, gal, man]) d.value.mdn -= 204;
    const power = toDb(fromDb(atm.value.mdn) + fromDb(gal.value.mdn) + fromDb(man.value.mdn));
    let sigHi = Math.log(1 + sum.vu / sq(sum.au));
    let sigLo = Math.log(1 + sum.vl / sq(sum.al));
    if (atm.value.hi > 12 || atm.value.lo > 12) {
      let s = 2 * (Math.log(sum.au) - (power + 204) * NP_IN_DB);
      if (s > 0) sigHi = Math.min(s, sigHi);
      s = 2 * (Math.log(sum.al) - (power + 204) * NP_IN_DB);
      if (s > 0) sigLo = Math.min(s, sigLo);
    }
    const mdn = DB_IN_NP * (Math.log(sum.au) - sigHi / 2) - 204;
    const hi = 5.56765 * Math.sqrt(sigHi);
    const lo = 5.56765 * Math.sqrt(sigLo);
    // Prediction errors, only needed for the median here
    const qa = fromDb(atm.value.mdn - mdn);
    const qg = penetrates ? fromDb(gal.value.mdn - mdn) : 0;
    const qm = fromDb(man.value.mdn - mdn);
    this.combined = {
      value: { mdn, lo, hi },
      error: { mdn: Math.sqrt(sq(qa * atm.error.mdn) + sq(qg * gal.error.mdn) + sq(qm * man.error.mdn)), lo: 0, hi: 0 },
    };
  }
}

// --- the prediction ---------------------------------------------------------

export interface Circuit {
  from: GeoPoint;
  to: GeoPoint;
  month: number; // 1-12
  ssn: number;
  /** UTC hour, 0-23 (0 is treated as VOACAP's 24). */
  hour: number;
  powerWatts: number;
  /** Required SNR in a 1 Hz bandwidth, dB. */
  requiredSnr: number;
  /** Man-made noise at 3 MHz, dB below 1 W (145 residential, 150 rural). */
  noise: number;
  /** Lowest usable take-off angle, degrees. */
  minAngle?: number;
}

export interface FreqPrediction {
  freq: number;
  /** Share of days in the month on which the required SNR is met, 0-1. */
  reliability: number;
  /** Median SNR in a 1 Hz bandwidth, dB. */
  snr: number;
  /** Share of days on which this frequency is below the MUF, 0-1. */
  mufDay: number;
  totalLoss: number;
}

export interface CircuitPrediction { muf: number; distanceKm: number; freqs: FreqPrediction[] }

interface Result { sig: Signal; layer: number; hops: number; virtHeight: number; elevation: number }

interface Context {
  map: FourierMaps; path: Path; cps: ControlPoint[]; profiles: Profile[]; current: Profile;
  noise: Noise; muf: CircuitMuf; minAngle: number; powerDbw: number; requiredSnr: number;
  absorption: number; adjDE: number; adjA: number; adjB: number; adj10: number; adj90: number; adjAuroral: number;
}

function createProfiles(cps: ControlPoint[]): Profile[] {
  // [E and F1 from, F2 from, latitude and F2 time from] for each profile
  const slots = cps.length === 1 ? [[0, 0, 0]]
    : cps.length === 3 ? [[0, 1, 1], [2, 1, 1]]
      : [[0, 1, 1], [2, 2, 2], [4, 3, 3]];
  return slots.map(([ei, fi, mid]) => {
    const p = new Profile(cps[ei].e, cps[ei].f1, cps[fi].f2);
    p.lat = cps[mid].loc.lat;
    p.magLat = cps[ei].magLat;
    p.localTimeE = cps[ei].localTime;
    p.localTimeF2 = cps[mid].localTime;
    p.gyroFreq = cps[ei].gyroFreq;
    if (p.f1.fo > 0) {
      if (p.f1.fo <= p.e.fo + 0.2 || p.f2.fo <= p.f1.fo + 0.2) p.f1.fo = 0;
      else p.f1.hm = Math.min(p.f1.hm, p.f2.hm);
    }
    p.f2.ym = Math.min(p.f2.ym, p.f2.hm - p.e.hm - 2);
    return p;
  });
}

function angleCount(dist: number, minAngle: number): number {
  let result = [40, 34, 29, 24, 19, 14, 12, 9][Math.min(7, Math.trunc(dist / km(2000)))];
  if (minAngle > 0 && ANGLES[result] < minAngle + 10 * RAD) {
    const i = ANGLES.findIndex((a, n) => n > 0 && a >= minAngle + 8.5 * RAD);
    if (i > 0) result = i;
  }
  return result;
}

/** Losses and fading margins that hold for every frequency on the path. */
function distributionTables(map: FourierMaps, profiles: Profile[], current: Profile, path: Path, muf: CircuitMuf) {
  let absorption = 0, foE = 0, magLat = 0;
  const avg = { value: { mdn: 0, lo: 0, hi: 0 }, error: { mdn: 0, lo: 0, hi: 0 } };
  for (const p of profiles) {
    foE += p.e.fo;
    magLat += Math.abs(p.magLat);
    p.absorptionIndex = Math.max(0.1, -0.04 + Math.exp(-2.937 + 0.8445 * p.e.fo));
    absorption += p.absorptionIndex;
    const loss = map.excessiveSystemLoss(p.magLat, p.localTimeE, path.dist > km(2500));
    avg.value.mdn += loss.value.mdn;
    avg.value.lo += loss.value.lo;
    avg.value.hi += loss.value.hi;
  }
  const n = profiles.length;
  foE /= n;
  magLat /= n;
  absorption /= n;
  const mdn = avg.value.mdn / n, lo = avg.value.lo / n, hi = avg.value.hi / n;

  const adjDE = interpolateTable(90, current.igramTrue, current.igramFreq) / current.e.fo;
  const k = foE > 2 ? 1 : foE > 0.5 ? (foE - 0.5) / 1.5 : 0;
  const m = muf.info[F2];
  const ftab = magLat <= 40 * RAD ? m.fot
    : magLat <= 50 * RAD ? m.fot - (magLat - 40 * RAD) * (m.fot - 10) / (10 * RAD)
      : 10;
  const p = (f: number) => Math.max(0.1, mufProbability(ftab, f, f, m.sigLo, m.sigHi));
  const f2lsm = -toDb(p(m.muf));
  return {
    absorption, adjDE, adjA: 1.359 * k, adjB: 8.617 * k,
    adjAuroral: Math.max(0, mdn - f2lsm),
    adj90: Math.max(0.5, NORM_DECILE * lo - toDb(p(m.hpf)) - f2lsm),
    adj10: Math.max(1, NORM_DECILE * hi + toDb(p(m.fot)) + f2lsm),
  };
}

function groundLoss(cp: ControlPoint, elev: number, freq: number): number {
  if (elev < 1e-8) return 6;
  const x = 18000 * cp.gndSig / freq;
  const t = Math.cos(elev), q = Math.sin(elev);
  const r = q * q, s = r * r;
  const ert = cp.gndEps - t * t;
  const rho = Math.sqrt(ert * ert + x * x);
  const a = -Math.atan(x / ert);
  const u = cp.gndEps * cp.gndEps + x * x;
  const v = Math.sqrt(u);
  const asxv = Math.asin(x / v);
  const cv = Math.sqrt(rho * rho + u * u * s - 2 * rho * u * r * Math.cos(a + 2 * asxv))
    / (rho + u * r + 2 * Math.sqrt(rho) * v * q * Math.cos(0.5 * a + asxv));
  const ch = Math.sqrt(rho * rho + s - 2 * rho * r * Math.cos(a))
    / (rho + r + 2 * Math.sqrt(rho) * q * Math.cos(0.5 * a));
  return Math.abs(4.3429 * Math.log(0.5 * (ch * ch + cv * cv)));
}

const meanGroundLoss = (c: Context, elev: number, freq: number) =>
  c.cps.reduce((s, cp) => s + groundLoss(cp, elev, freq), 0) / c.cps.length;

/** Absorption and deviative loss of one hop. */
function layerLosses(c: Context, mode: Mode, profile: Profile, freq: number, index: number, dLayer: boolean) {
  let nsqr = 10.2, hEff = 100, adx = 0;
  if (dLayer) {
    const h = mode.ref.trueHeight;
    if (h < HTLOSS) nsqr = XNUZ * Math.exp(-2 * (1 + 3 * (h - 70) / 18) / HNU);
    hEff = Math.min(100, h);
    adx = c.adjA + c.adjB * Math.log(Math.max(mode.ref.vertFreq / profile.e.fo, c.adjDE));
  }
  const bc = (freq + profile.gyroFreq) ** 1.98;
  mode.absorptionLoss = 677.2 * index / (bc + nsqr) / cosOfIncidence(mode.ref.elevation, hEff);
  mode.deviationTerm = mode.ref.devLoss / (bc + nsqr) * ((mode.ref.vertFreq + profile.gyroFreq) ** 1.98 + nsqr)
    / cosOfIncidence(mode.ref.elevation, mode.ref.virtHeight) + adx;
}

function computeSignal(c: Context, mode: Mode, freq: number): void {
  const m = c.muf.info[mode.layer];
  const ref = mode.ref, sig = mode.sig;
  const hops = Math.trunc(c.path.dist / mode.hopDist + 0.01);
  const pathLen = hops * hopLength3D(ref.elevation, mode.hopDist, ref.virtHeight);
  sig.delay = pathLen / V_OF_L;
  const freeSpace = 32.45 + 2 * toDb(pathLen * freq);
  layerLosses(c, mode, c.current, freq, c.absorption, ref.vertFreq <= c.current.e.fo);
  mode.groundLoss = meanGroundLoss(c, ref.elevation, freq);
  sig.totalLoss = freeSpace + hops * (mode.absorptionLoss + mode.deviationTerm)
    + mode.groundLoss * (hops - 1) + c.adjAuroral;
  // MUF for this hop length
  const modeMuf = m.ref.vertFreq / cosOfIncidence(elevationAngle(mode.hopDist, m.ref.virtHeight), m.ref.trueHeight);
  sig.mufDay = mufProbability(freq, modeMuf, m.muf, m.sigLo, m.sigHi);
  if (sig.mufDay < 1e-4) sig.totalLoss -= Math.max(-24, 8 * Math.log10(sig.mufDay) + 32);
  const sec = 1 / cosOfIncidence(ref.elevation, ref.trueHeight);
  const xls = -toDb(Math.max(1e-6, mufProbability(freq, m.ref.vertFreq * sec, m.muf, m.sigLo, m.sigHi))) * sec;
  sig.totalLoss += hops * xls;
  const cpr = m.ref.vertFreq / m.muf;
  const lossLo = -toDb(Math.max(1e-6, mufProbability(freq, m.fot * sec * cpr, m.fot, m.sigLo, m.sigHi))) * sec;
  const lossHi = -toDb(Math.max(1e-6, mufProbability(freq, m.hpf * sec * cpr, m.hpf, m.sigLo, m.sigHi))) * sec;
  sig.power10 = Math.min(25, c.adj10 + hops * (lossLo - xls));
  sig.power90 = Math.min(25, c.adj90 + hops * (xls - lossHi));
  sig.power = c.powerDbw - sig.totalLoss;
  sig.snr = sig.power - c.noise.combined.value.mdn;
}

function calcReliability(c: Context, sig: Signal, clamp = false): void {
  sig.snr10 = Math.hypot(c.noise.combined.value.hi, sig.power10);
  sig.snr90 = Math.hypot(c.noise.combined.value.lo, sig.power90);
  if (clamp) {
    sig.snr10 = Math.max(0.2, sig.snr10);
    sig.snr90 = Math.min(30, sig.snr90);
  }
  let z = c.requiredSnr - sig.snr;
  z /= (z <= 0 ? sig.snr10 : sig.snr90) / NORM_DECILE;
  sig.reliability = 1 - cumulativeNormal(z);
}

/** Power of all modes added together, with its deciles. */
function sumModes(modes: Mode[], sig: Signal): void {
  const max = (f: (s: Signal) => number) => modes.reduce((a, m) => Math.max(a, f(m.sig)), -1000);
  const sum = (f: (s: Signal) => number, ref: number) =>
    modes.reduce((a, m) => (f(m.sig) - ref > -100 ? a + fromDb(f(m.sig) - ref) : a), 0);
  const low = (s: Signal) => s.power - s.power10;
  const mid = (s: Signal) => s.power;
  const high = (s: Signal) => s.power + s.power90;
  const maxLo = max(low), maxMid = max(mid), maxHi = max(high);
  const sLo = sum(low, maxLo), sMid = sum(mid, maxMid), sHi = sum(high, maxHi);
  sig.power = sMid > 0 ? maxMid + toDb(sMid) : -500;
  sig.power10 = Math.max(0.2, Math.min(30, sLo > 0 ? Math.abs(sig.power - toDb(sLo) - maxLo) : 0));
  sig.power90 = Math.max(0.2, Math.min(30, sHi > 0 ? Math.abs(maxHi + toDb(sHi) - sig.power) : 0));
}

function analyzeReliability(c: Context, modes: Mode[]): Result {
  if (!modes.length) return { sig: signal(), layer: E, hops: 0, virtHeight: 0, elevation: 0 };
  for (const m of modes) {
    if (m.ref.virtHeight <= 70) m.sig.reliability = 0.001;
    else calcReliability(c, m.sig);
  }
  // Most reliable; if close, fewer hops, then the stronger one.
  let best = modes[0];
  for (const m of modes.slice(1)) {
    if (m.sig.reliability > best.sig.reliability + 0.05) best = m;
    else if (m.sig.reliability < best.sig.reliability - 0.05) continue;
    else if (m.hops < best.hops) best = m;
    else if (m.hops > best.hops) continue;
    else if (m.sig.snr > best.sig.snr) best = m;
  }
  const sig = { ...best.sig };
  if (modes.length > 1) {
    sumModes(modes, sig);
    sig.snr = best.sig.snr + sig.power - best.sig.power;
    calcReliability(c, sig, true);
  }
  return { sig, layer: best.layer, hops: best.hops, virtHeight: best.ref.virtHeight, elevation: best.ref.elevation };
}

function shortModel(c: Context, freq: number, refl: Reflectrix): Result {
  const info = c.muf.info;
  let minHops = Math.min(info[E].hops, info[F2].hops);
  if (c.current.f1.fo > 0) minHops = Math.min(minHops, info[F1].hops);
  let from = minHops, to = minHops;
  if (refl.maxDistance > 0) {
    from = Math.max(minHops, Math.trunc(c.path.dist / refl.maxDistance) + 1);
    const maxHops = Math.max(from, Math.trunc(c.path.dist / refl.skipDistance));
    to = Math.min(maxHops, from + 2);
    if (from > minHops) from = Math.max(minHops, to - 2);
  }
  let modes: Mode[] = [];
  for (let hops = from; hops <= to; hops++) {
    refl.findModes(c.path.dist / hops, hops);
    refl.addOverTheMufAndVertical(c.path.dist / hops, hops, c.muf);
    modes = modes.concat(refl.modes);
  }
  for (const m of modes) computeSignal(c, m, freq);
  return analyzeReliability(c, modes);
}

// Long paths: the best ray at each end, with the losses of the stretch between.
const DELOPT = 3 * RAD;

function listModes(c: Context, refl: Reflectrix): Mode[] {
  const finish = (mode: Mode) => {
    const p = refl.profile;
    layerLosses(c, mode, p, refl.mhz, p.absorptionIndex, mode.ref.vertFreq < p.e.fo);
    mode.groundLoss = meanGroundLoss(c, mode.ref.elevation, refl.mhz);
    const m = c.muf.info[c.muf.layer];
    mode.sig.mufDay = mufProbability(refl.mhz, m.muf, m.muf, m.sigLo, m.sigHi);
    mode.absorptionLoss -= toDb(mode.sig.mufDay) / cosOfIncidence(mode.ref.elevation, mode.ref.trueHeight);
    return mode;
  };
  const reach = Math.min(km(4000), c.path.dist);
  const result = refl.refl
    .filter(m => m.ref.virtHeight >= 70 && reach / m.hopDist >= 0.9 && m.ref.elevation >= c.minAngle)
    .map(m => finish({ ...m, ref: { ...m.ref }, sig: signal() }));
  if (result.length) return result;
  // Penetrated the layer: use the over-the-MUF mode
  const m = c.muf.info[c.muf.layer];
  const mode = newMode(c.muf.layer);
  Object.assign(mode, { ref: { ...m.ref }, hops: m.hops, hopDist: c.path.dist / m.hops });
  return [finish(mode)];
}

function optimumMode(c: Context, modes: Mode[]): Mode {
  const reach = Math.min(km(4000), c.path.dist);
  const score = (m: Mode) => {
    const hops = reach / m.hopDist;
    return {
      gain: -hops * (m.absorptionLoss + m.deviationTerm),
      frac: Math.abs(hops - round(hops)),
      angle: Math.abs(m.ref.elevation - DELOPT),
    };
  };
  let best = modes[0];
  let b = score(best);
  for (const m of modes.slice(1)) {
    const s = score(m);
    if (s.gain < b.gain - 3) continue;
    if (s.gain <= b.gain + 3) {
      if (s.frac > b.frac + 0.1) continue;
      if (s.frac >= b.frac - 0.1 && s.angle > b.angle) continue;
    }
    best = m;
    b = s;
  }
  return best;
}

/** The part of the path over which E-layer "M" hops carry the signal. */
function mModeDistance(c: Context, ionoDist: number, freq: number): number {
  const [a, mid, b] = c.profiles.map(p => p.e.fo / cosOfIncidence(DELOPT, p.e.hm));
  const fp1 = Math.max(a, b), fp3 = Math.min(a, b);
  if (fp1 >= mid || freq >= mid + 0.001 || freq <= fp1 - 0.001) return 0;
  let d = 0.5 * ionoDist * (mid - freq) * (1 / (mid - fp1) + 1 / (mid - fp3));
  if (d <= km(1000)) d = 0;
  if (ionoDist <= d + km(1000)) d = 0;
  return d;
}

function absorptionPerKm(c: Context, freq: number, elev: number, virtHeight: number, dist: number, index: number): number {
  if (dist <= 0 || virtHeight <= 70) return 1000;
  const bc = (freq + c.profiles[1].gyroFreq) ** 1.98;
  const perHop = 677.2 * index / (bc + 10.2) / cosOfIncidence(elev, 100);
  return perHop * (dist / hopDistance(elev, virtHeight)) / (dist * EARTH_R);
}

function longModel(c: Context, freq: number, txRefl: Reflectrix, rxRefl: Reflectrix): Result {
  const tx = optimumMode(c, listModes(c, txRefl));
  const rx = optimumMode(c, listModes(c, rxRefl));
  const mode = newMode(tx.layer);
  const elev = 0.5 * (tx.ref.elevation + rx.ref.elevation);
  const virtHeight = 0.5 * (tx.ref.virtHeight + rx.ref.virtHeight);
  mode.ref.virtHeight = virtHeight;
  const hopDist = hopDistance(elev, virtHeight);
  const ramp = hopLength3D(elev, hopDist, virtHeight);
  const pathLen = ramp + (EARTH_R + virtHeight) * Math.max(0.001, c.path.dist - hopDist);
  const convergence = Math.min(15, toDb(pathLen / EARTH_R * Math.cos(elev) / Math.max(0.000001, Math.abs(Math.sin(c.path.dist)))));
  const freeSpace = 36.58 + 2 * toDb(0.6214 * pathLen * freq) - convergence;
  const distI = c.path.dist - 0.5 * (tx.hopDist + rx.hopDist);
  const distM = mModeDistance(c, distI, freq);
  const distF = Math.max(0, distI - distM);
  const lossM = distM * EARTH_R * absorptionPerKm(c, freq, elev, virtHeight, distM, 0.1);
  const lossF = distF * EARTH_R * absorptionPerKm(c, freq, elev, virtHeight, distF, c.absorption);
  const ends = 0.5 * (tx.absorptionLoss + tx.deviationTerm) + 0.5 * (rx.absorptionLoss + rx.deviationTerm);
  mode.groundLoss = 0.5 * (tx.groundLoss + rx.groundLoss);
  const groundHops = Math.max(1, distF / (0.5 * (tx.hopDist + rx.hopDist)));
  const sig = mode.sig;
  sig.totalLoss = freeSpace + ends + lossM + lossF + (groundHops - 1) * mode.groundLoss + c.adjAuroral;
  const hopCount = Math.max(1, c.path.dist / (tx.hopDist + rx.hopDist));
  mode.hops = Math.trunc(hopCount);
  sig.delay = pathLen / V_OF_L;
  mode.ref.elevation = tx.ref.elevation;
  sig.power = c.powerDbw - sig.totalLoss;
  sig.snr = sig.power - c.noise.combined.value.mdn;
  const deciles = (layer: number) => {
    const m = c.muf.info[layer];
    const log = (f: number) => -toDb(mufProbability(freq, f, f, m.sigLo, m.sigHi));
    const cs = m.ref.vertFreq / m.muf;
    const muf = log(m.muf);
    return { lo: (log(m.fot) - muf) / cs, hi: (muf - log(m.hpf)) / cs };
  };
  let dec = deciles(tx.layer);
  if (rx.layer !== tx.layer) {
    const other = deciles(rx.layer);
    dec = { lo: 0.5 * (dec.lo + other.lo), hi: 0.5 * (dec.hi + other.hi) };
  }
  sig.power10 = Math.min(25, c.adj10 + hopCount * dec.lo);
  sig.power90 = Math.min(25, c.adj90 + hopCount * dec.hi);
  sig.mufDay = Math.min(tx.sig.mufDay, rx.sig.mufDay);
  return analyzeReliability(c, [mode]);
}

function combineShortAndLong(c: Context, short: Result, long: Result): Result {
  const shortLow = short.sig.power - Math.abs(short.sig.power10);
  const longLow = long.sig.power - Math.abs(long.sig.power10);
  if (shortLow > longLow) return short;
  if (c.path.dist >= km(10000)) return long;
  const r = (c.path.dist - km(7000)) / (km(10000) - km(7000));
  const sig = { ...long.sig };
  sig.power = shortLow + toDb(r * (fromDb(longLow - shortLow) - 1) + 1) + long.sig.power10;
  sig.totalLoss = c.powerDbw - sig.power;
  sig.snr = sig.power - c.noise.combined.value.mdn;
  calcReliability(c, sig, true);
  return { ...long, sig };
}

/** Predicts one path at one hour for each frequency (MHz), by the short great circle. */
export function predictCircuit(circuit: Circuit, data: MonthData, freqs: number[]): CircuitPrediction {
  const utc = (circuit.hour || 24) / 24;
  const minAngle = (circuit.minAngle ?? 3) * RAD;
  const map = new FourierMaps(data, circuit.ssn, utc);
  const path = new Path(circuit.from, circuit.to);
  const d = path.dist;
  const at = d <= km(2000.01) ? [0.5 * d]
    : d <= km(4000) ? [km(1000), 0.5 * d, d - km(1000)]
      : [km(1000), km(2000), 0.5 * d, d - km(2000), d - km(1000)];
  const cps = at.map(x => controlPoint(path.pointAt(x), utc, circuit.month, map));
  const noise = new Noise(map, path.rx, localTimeAt(utc, path.rx.lon), circuit.noise);
  const profiles = createProfiles(cps);
  const muf = circuitMuf(profiles, d, minAngle, map);
  const current = selectProfile(profiles);
  const count = angleCount(d, minAngle);
  const prepare = (p: Profile) => {
    p.computeIonogram();
    p.computeObliqueFreqs(count);
    p.computeDeviativeLoss(muf.info);
  };
  prepare(current);
  const tables = distributionTables(map, profiles, current, path, muf);
  const isLong = d >= km(7000);
  if (isLong) {
    prepare(profiles[0]);
    prepare(profiles[profiles.length - 1]);
  }
  const c: Context = {
    map, path, cps, profiles, current, noise, muf, minAngle,
    powerDbw: toDb(circuit.powerWatts), requiredSnr: circuit.requiredSnr, ...tables,
  };
  const results = freqs.map(freq => {
    noise.compute(freq, profiles[profiles.length - 1].f2.fo);
    const refl = new Reflectrix(minAngle, freq, current);
    let result = shortModel(c, freq, refl);
    if (isLong) {
      const first = profiles[0], last = profiles[profiles.length - 1];
      const txRefl = first === current ? refl : new Reflectrix(minAngle, freq, first);
      const rxRefl = last === current ? refl : new Reflectrix(minAngle, freq, last);
      result = combineShortAndLong(c, result, longModel(c, freq, txRefl, rxRefl));
    }
    const { reliability, snr, mufDay, totalLoss } = result.sig;
    return { freq, reliability, snr, mufDay, totalLoss };
  });
  return { muf: muf.muf, distanceKm: d * EARTH_R, freqs: results };
}
