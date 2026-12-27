// Numerical maps of the ionosphere, noise and losses, read from the monthly
// coefficient files. Translated from DVOACAP's FrMaps.pas (see NOTICE.md).

export const RAD = Math.PI / 180;
export const TWO_PI = 2 * Math.PI;
export const HALF_PI = Math.PI / 2;
export const NORM_DECILE = 1.28;

/** Pascal's Round: halves go to the even neighbour. */
export function round(x: number): number {
  const f = Math.floor(x);
  const d = x - f;
  return d > 0.5 || (d === 0.5 && f % 2 !== 0) ? f + 1 : f;
}

export interface Triple { mdn: number; lo: number; hi: number }
export interface Distribution { value: Triple; error: Triple }

export const VarMap = { EsU: 0, EsM: 1, EsL: 2, F2: 3, Fm3: 4, Er: 5 } as const;
export type VarMapKind = (typeof VarMap)[keyof typeof VarMap];
/** Fixed maps 0-5 are the six 4-hour noise maps. */
export const LAND_MASS = 6;
export const YM_F2 = 7;

type Table = Float64Array[];

/** The two monthly files (Coeff##.dat and FOF2CCIR##.dat), decoded. */
export interface MonthData {
  ikim: Int32Array;
  dud: Float32Array; fam: Float32Array; sys: Float32Array;
  fakp: Float32Array; fakabp: Float32Array; xfm3cf: Float32Array;
  anew: Float32Array; bnew: Float32Array; achi: Float32Array; bchi: Float32Array;
  fakmap: Float32Array; abmap: Float32Array; f2d: Float32Array; perr: Float32Array;
  xesmcf: Float32Array; xpmap: Float32Array; xeslcf: Float32Array; xesucf: Float32Array;
  xercof: Float32Array; xf2cof: Float32Array;
}

export function parseMonthData(coeff: ArrayBuffer, fof2: ArrayBuffer): MonthData {
  if (coeff.byteLength !== 38480 || fof2.byteLength !== 7904) {
    throw new Error("Propagation coefficient files are the wrong size");
  }
  const ints = new DataView(coeff);
  const ikim = Int32Array.from({ length: 60 }, (_, i) => ints.getInt32(4 * i, true));
  const reader = (buffer: ArrayBuffer, start: number) => {
    const view = new DataView(buffer);
    let offset = start;
    return (n: number) => Float32Array.from({ length: n }, () => {
      const v = view.getFloat32(offset, true);
      offset += 4;
      return v;
    });
  };
  const read = reader(coeff, 240);
  // Object properties are evaluated in order, which is the order in the file.
  return {
    ikim,
    dud: read(300), fam: read(168), sys: read(864), fakp: read(2784), fakabp: read(12),
    xfm3cf: read(882), anew: read(3), bnew: read(3), achi: read(2), bchi: read(2),
    fakmap: read(464), abmap: read(6), f2d: read(576), perr: read(216), xesmcf: read(854),
    xpmap: read(928), xeslcf: read(550), xesucf: read(550), xercof: read(396),
    xf2cof: reader(fof2, 0)(1976),
  };
}

export class FourierMaps {
  private cofion: Table[] = [];
  private coefV: Float64Array[] = [];
  private hmym = new Float64Array(464);
  readonly data: MonthData;
  readonly ssn: number;

  /** utc is the fraction of the day, 1/24 to 1. */
  constructor(data: MonthData, ssn: number, utc: number) {
    this.data = data;
    this.ssn = ssn;
    const blend = (src: Float32Array, rows: number, cols: number, r: number): Table =>
      Array.from({ length: rows }, (_, i) => Float64Array.from({ length: cols }, (_, j) =>
        src[i * cols + j] * (1 - r) + src[rows * cols + i * cols + j] * r));
    const r100 = ssn / 100;
    const r125 = (ssn - 25) / 100;
    const r150 = (ssn - 10) / 140;
    this.cofion[VarMap.F2] = blend(data.xf2cof, 76, 13, r100);
    this.cofion[VarMap.EsM] = blend(data.xesmcf, 61, 7, r150);
    // The data files have the foEs deciles under each other's names.
    this.cofion[VarMap.EsL] = blend(data.xesucf, 55, 5, r150);
    this.cofion[VarMap.EsU] = blend(data.xeslcf, 55, 5, r150);
    this.cofion[VarMap.Fm3] = blend(data.xfm3cf, 49, 9, r100);
    this.cofion[VarMap.Er] = blend(data.xercof, 22, 9, r150);
    for (let i = 0; i < 464; i++) this.hmym[i] = data.xpmap[i] * (1 - r125) + data.xpmap[464 + i] * r125;

    const w = (utc - 0.5) * TWO_PI;
    for (let m = VarMap.EsU; m <= VarMap.Er; m++) {
      const harmonics = data.ikim[m * 10 + 9];
      this.coefV[m] = Float64Array.from(this.cofion[m], row => {
        let v = row[0];
        for (let j = 1; j <= harmonics; j++) v += Math.sin(j * w) * row[2 * j - 1] + Math.cos(j * w) * row[2 * j];
        return v;
      });
    }
  }

  fixedMap(kind: number, lat: number, eastLon: number): number {
    const { fakp, fakmap, fakabp, abmap } = this.data;
    const [table, base] = kind < LAND_MASS ? [fakp, kind * 464]
      : kind === LAND_MASS ? [fakmap, 0] : [this.hmym, 0];
    const ab = kind < 6 ? [fakabp[2 * kind], fakabp[2 * kind + 1]]
      : [abmap[2 * (kind - 6)], abmap[2 * (kind - 6) + 1]];
    const [lm, ln] = kind === YM_F2 ? [15, 10] : [29, 15];
    let result = ab[0] + ab[1] * (lat + HALF_PI);
    for (let m = 0; m < lm; m++) {
      let r = 0;
      for (let n = 0; n < ln; n++) r += Math.sin((n + 1) * 0.5 * eastLon) * table[base + n * 29 + m];
      result += Math.sin((m + 1) * (lat + HALF_PI)) * (r + table[base + 15 * 29 + m]);
    }
    return result;
  }

  /** lat is latitude or magnetic dip, depending on the map; cosLat is cos(latitude). */
  varMap(kind: VarMapKind, lat: number, eastLon: number, cosLat: number): number {
    const coef = this.coefV[kind];
    const ikim = this.data.ikim;
    const g = new Float64Array(coef.length + 2);
    const sx = Math.sin(lat);
    g[1] = sx;
    let last = ikim[kind * 10];
    for (let i = 2; i <= last; i++) g[i] = g[i - 1] * sx;
    let powerCx = cosLat;
    for (let pwr = 1; pwr <= 8; pwr++) {
      let i = last + 1;
      last = ikim[kind * 10 + pwr];
      if (i >= last) break;
      g[i] = powerCx * Math.cos(pwr * eastLon);
      g[i + 1] = powerCx * Math.sin(pwr * eastLon);
      for (i += 2; i < last; i += 2) {
        g[i] = sx * g[i - 2];
        g[i + 1] = sx * g[i - 1];
      }
      powerCx *= cosLat;
    }
    let result = coef[0];
    for (let i = 1; i <= last; i++) result += g[i] * coef[i];
    return result;
  }

  zenMax(magDip: number): number {
    const { achi, bchi } = this.data;
    return RAD * (achi[0] + bchi[0] * this.ssn + (achi[1] + bchi[1] * this.ssn) * Math.cos(magDip));
  }

  foF1(zenAngle: number): number {
    const { anew, bnew } = this.data;
    const c = Math.cos(zenAngle);
    return anew[0] + bnew[0] * this.ssn + (anew[1] + bnew[1] * this.ssn) * c + (anew[2] + bnew[2] * this.ssn) * c * c;
  }

  f2Deviation(muf: number, lat: number, localTime: number, above: boolean): number {
    let t = Math.trunc(localTime * 6 + 0.55);
    if (t >= 6) t = 0;
    let l = Math.min(7, Math.max(0, Math.trunc(8.5 - Math.abs(lat) * 0.1 / RAD)));
    if (!above) l += 8;
    let s = this.ssn <= 50 ? 0 : this.ssn <= 100 ? 1 : 2;
    if (lat <= 0) s += 3;
    return Math.max(0.001, Math.abs((1 - this.data.f2d[(t * 6 + s) * 16 + l]) * muf) / NORM_DECILE);
  }

  excessiveSystemLoss(magLat: number, localTime: number, over2500km: boolean): Distribution {
    const { sys, perr } = this.data;
    const nn = over2500km ? 3 : 0;
    const nd = magLat < 0 ? 3 : 0;
    const hour = round(localTime * 24);
    let lj = Math.floor(hour / 3 - 0.33);
    if (lj < 0) lj = 7;
    if (magLat < 0) lj += 8;
    let ld = Math.floor(hour / 6 - 0.33);
    if (ld < 0) ld = 3;
    const kj = Math.max(0, Math.min(8, round((Math.abs(magLat / RAD) - 40) / 5)));
    const s = (n: number) => sys[(n * 16 + lj) * 9 + kj];
    const p = (n: number) => perr[(n * 4 + ld) * 9 + kj];
    return {
      value: { mdn: s(nn + 1), hi: s(nn + 2) / NORM_DECILE, lo: s(nn) / NORM_DECILE },
      error: { mdn: p(nd), hi: p(nd + 1), lo: p(nd + 2) },
    };
  }

  fam(i1: number, i2: number, u: number): number {
    const base = (i1 * 2 + i2) * 7;
    let r = this.data.fam[base];
    for (let i = 1; i < 7; i++) r = u * r + this.data.fam[base + i];
    return r;
  }

  dud(i1: number, i2: number, u: number): number {
    const base = (i1 * 12 + i2) * 5;
    let r = this.data.dud[base];
    for (let i = 1; i < 5; i++) r = u * r + this.data.dud[base + i];
    return r;
  }
}
