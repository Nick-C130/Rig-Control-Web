// @vitest-environment node
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { predictCircuit, type Circuit } from "./engine";
import { parseMonthData, type MonthData } from "./maps";

const buffer = (file: string) => Uint8Array.from(fs.readFileSync(path.join(__dirname, "data", file))).buffer;
const month = (m: number): MonthData => {
  const mm = String(m).padStart(2, "0");
  return parseMonthData(buffer(`Coeff${mm}.dat`), buffer(`FOF2CCIR${mm}.dat`));
};
const rad = (lat: number, lon: number) => ({ lat: (lat * Math.PI) / 180, lon: (lon * Math.PI) / 180 });

// Output of the original VOACAP 12.0722A with isotropic antennas, from DVOACAP's samples.
const reference = fs.readFileSync(path.resolve(__dirname, "../../../tests/fixtures/voacap/voacapx.out"), "utf8");

/** One block per hour: the MUF, the frequencies and the rows under them (MUF column left out). */
function blocks(text: string) {
  const lines = text.split(/\r?\n/);
  return lines.flatMap((line, i) => {
    if (!/FREQ\s*$/.test(line) || !/^\s*\d+\.\d\s/.test(line)) return [];
    const [hour, muf, ...freqs] = line.replace("FREQ", "").trim().split(/\s+/).map(Number);
    const used = freqs.filter(f => f > 0);
    const row = (label: string) => {
      const found = lines.slice(i + 1, i + 26).find(l => l.trimEnd().endsWith(` ${label}`))!;
      // Fixed columns of 5: the hour's, the MUF's, then one per frequency.
      return used.map((_, k) => Number(found.slice(11 + 5 * k, 16 + 5 * k)));
    };
    return [{ hour, muf, freqs: used, rel: row("REL"), snr: row("SNR"), mufDay: row("MUFday") }];
  });
}

const tangierToBelgrade: Omit<Circuit, "hour"> = {
  from: rad(35.8, -5.9), to: rad(44.9, 20.5), month: 6, ssn: 100,
  powerWatts: 500_000, requiredSnr: 73, noise: 145, minAngle: 0.1,
};

describe("predictCircuit", () => {
  const data = month(6);
  const cases = blocks(reference).map(b => ({ ...b, got: predictCircuit({ ...tangierToBelgrade, hour: b.hour }, data, b.freqs) }));

  it("reads all 24 hours of the reference", () => {
    expect(cases).toHaveLength(24);
    expect(cases[0].freqs).toHaveLength(9);
  });

  it("matches VOACAP's MUF", () => {
    for (const c of cases) expect(Math.abs(c.got.muf - c.muf), `hour ${c.hour}`).toBeLessThanOrEqual(0.1);
  });

  it("matches VOACAP's reliability, SNR and MUF days", () => {
    const off: string[] = [];
    for (const c of cases) {
      c.got.freqs.forEach((f, k) => {
        const d = [f.reliability - c.rel[k], f.snr - c.snr[k], f.mufDay - c.mufDay[k]].map(Math.abs);
        if (d[0] > 0.03 || d[1] > 1.5 || d[2] > 0.02) {
          off.push(`${c.hour} h ${c.freqs[k]} MHz: REL ${f.reliability.toFixed(2)}/${c.rel[k]} SNR ${f.snr.toFixed(0)}/${c.snr[k]} MUFday ${f.mufDay.toFixed(2)}/${c.mufDay[k]}`);
        }
      });
    }
    expect(off).toEqual([]);
  });
});

// VOACAP 16.1207a runs from the same samples: 80 W, SSB, a directional antenna.
// The antenna changes signal levels, so only the values it cannot touch are compared.
describe("predictCircuit on long paths", () => {
  const data = month(11);
  const paths = [
    ["philadelphia-london", rad(39.94, -75.21), rad(51.52, -0.12), 5700],
    ["philadelphia-tokyo", rad(39.94, -75.21), rad(35.69, 139.62), 10900],
    ["london-sydney", rad(51.52, -0.12), rad(-33.85, 151.21), 16990],
  ] as const;

  it.each(paths)("%s matches VOACAP's MUF and MUF days", (name, from, to, km) => {
    const hours = blocks(fs.readFileSync(path.resolve(__dirname, `../../../tests/fixtures/voacap/${name}.txt`), "utf8"));
    expect(hours).toHaveLength(24);
    for (const b of hours) {
      const got = predictCircuit(
        { from, to, month: 11, ssn: 81, hour: b.hour, powerWatts: 80, requiredSnr: 38, noise: 153, minAngle: 3 },
        data, b.freqs);
      expect(Math.abs(got.distanceKm - km)).toBeLessThan(100);
      expect(Math.abs(got.muf - b.muf), `${b.hour} h MUF`).toBeLessThanOrEqual(0.1);
      got.freqs.forEach((f, k) =>
        expect(Math.abs(f.mufDay - b.mufDay[k]), `${b.hour} h ${f.freq} MHz`).toBeLessThanOrEqual(0.15));
    }
  });
});
