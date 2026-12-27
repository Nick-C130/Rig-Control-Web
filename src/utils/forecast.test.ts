// @vitest-environment node
import fs from "fs";
import path from "path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FORECAST_BANDS, averageSfi, forecast24h, loadSfi, rememberSfi, ssnFromSfi, type ForecastInput } from "./forecast";
import { parseMonthData } from "./voacap/maps";

const buffer = (file: string) => Uint8Array.from(fs.readFileSync(path.join(__dirname, "voacap/data", file))).buffer;
const load = async (month: number) => {
  const mm = String(month).padStart(2, "0");
  return parseMonthData(buffer(`Coeff${mm}.dat`), buffer(`FOF2CCIR${mm}.dat`));
};

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => store.set(k, v),
  });
});

describe("solar flux", () => {
  it("converts to the sunspot number VOACAP expects", () => {
    expect(ssnFromSfi(63.7)).toBe(0);
    expect(ssnFromSfi(50)).toBe(0);
    // 63.7 + 0.728*100 + 0.00089*100² = 145.4
    expect(ssnFromSfi(145.4)).toBeCloseTo(100, 5);
  });

  it("keeps one reading a day for 30 days", () => {
    const day = 86_400_000;
    const start = Date.UTC(2026, 10, 1, 12);
    rememberSfi(100, start);
    rememberSfi(110, start + 1000);
    expect(loadSfi()).toEqual([{ day: "2026-11-01", sfi: 110 }]);
    rememberSfi(130, start + 10 * day);
    expect(averageSfi(loadSfi())).toBe(120);
    rememberSfi(150, start + 40 * day);
    expect(loadSfi().map(r => r.sfi)).toEqual([150]);
    rememberSfi(0, start + 41 * day);
    expect(loadSfi()).toHaveLength(1);
  });

  it("ignores a damaged store", () => {
    store.set("forecast-sfi", "not json");
    expect(loadSfi()).toEqual([]);
    expect(averageSfi([])).toBeNull();
  });
});

describe("forecast24h", () => {
  const input: ForecastInput = {
    from: { lat: -33.9, lon: 151.2 }, to: { lat: -37.8, lon: 144.96 },
    ssn: 100, powerWatts: 20, mode: "ssb", noise: "rural", start: Date.UTC(2026, 11, 31, 12),
  };
  const mean = (hours: Awaited<ReturnType<typeof forecast24h>>) =>
    hours.flatMap(h => h.reliability).reduce((a, b) => a + b, 0);

  it("gives 24 hours across a month boundary", async () => {
    const asked = vi.fn(load);
    const hours = await forecast24h(input, asked);
    expect(hours).toHaveLength(24);
    expect(new Set(asked.mock.calls.map(c => c[0]))).toEqual(new Set([12, 1]));
    for (const h of hours) {
      expect(h.reliability).toHaveLength(FORECAST_BANDS.length);
      for (const r of h.reliability) expect(r >= 0 && r <= 1).toBe(true);
    }
  });

  it("is more hopeful with more power or a mode that needs less signal", async () => {
    const base = mean(await forecast24h(input, load));
    expect(mean(await forecast24h({ ...input, powerWatts: 100 }, load))).toBeGreaterThan(base);
    expect(mean(await forecast24h({ ...input, mode: "ft8" }, load))).toBeGreaterThan(base);
    expect(mean(await forecast24h({ ...input, noise: "suburb" }, load))).toBeLessThan(base);
  });

  it("copes with a destination in the same grid and on the far side of the world", async () => {
    for (const to of [input.from, { lat: 33.9, lon: -28.8 }]) {
      for (const h of await forecast24h({ ...input, to }, load)) {
        for (const r of h.reliability) expect(Number.isFinite(r)).toBe(true);
      }
    }
  });
});
