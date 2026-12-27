// @vitest-environment node
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { coverage, type CoverageInput } from "./coverage";
import { LEVELS, levelFor } from "./forecast";
import { gridToLatLon, latLonToGrid } from "./propagation";
import { parseMonthData } from "./voacap/maps";
import { segments } from "../components/SignalGraph";

const buffer = (file: string) => Uint8Array.from(fs.readFileSync(path.join(__dirname, "voacap/data", file))).buffer;
const data = parseMonthData(buffer("Coeff12.dat"), buffer("FOF2CCIR12.dat"));
const input: CoverageInput = {
  from: { lat: -33.9, lon: 151.2 }, ssn: 100, powerWatts: 20, noise: "rural", freq: 14.2,
  time: Date.UTC(2026, 11, 27, 3), centerLon: 151.2, view: { x: 135, y: 101.4, w: 90, h: 45 },
};

describe("coverage", () => {
  it("outlines where each mode reaches, inside the view", async () => {
    const areas = (await coverage(input, data))!;
    expect(areas.map(a => a.id)).toContain("ft8");
    for (const a of areas) {
      expect(a.path.startsWith("M")).toBe(true);
      expect(a.path).not.toContain("NaN");
      for (const [, x, y] of a.path.matchAll(/[ML](-?[\d.]+) (-?[\d.]+)/g)) {
        expect(Number(x) >= 135 && Number(x) <= 225).toBe(true);
        expect(Number(y) >= 101.4 && Number(y) <= 146.4).toBe(true);
      }
    }
  });

  it("stops when the settings have changed", async () => {
    const world = { ...input, view: { x: 0, y: 0, w: 360, h: 180 } };
    expect(await coverage(world, data, () => true)).toBeNull();
  });
});

describe("signal levels", () => {
  it("names the most demanding mode that works", () => {
    expect([40, 30, 15, 8, 0].map(s => levelFor(s)?.id ?? null)).toEqual(["ssb", "cw", "ft8", "wspr", null]);
  });

  it("colours them from red for the weakest to blue for the best", () => {
    expect(LEVELS.map(l => [l.id, l.color])).toEqual([["wspr", "#dc2626"], ["ft8", "#f59e0b"], ["cw", "#16a34a"], ["ssb", "#3b82f6"]]);
  });

  it("cuts the graph line at each threshold and leaves gaps below WSPR", () => {
    expect(segments([0, 40]).map(s => s.color)).toHaveLength(4);
    expect(segments([0, 0])).toEqual([]);
  });
});

describe("latLonToGrid", () => {
  it("gives a grid whose centre is close to the point", () => {
    for (const p of [{ lat: -33.9, lon: 151.2 }, { lat: 90, lon: 180 }, { lat: -90, lon: -180 }, { lat: 51.5, lon: -0.1 }]) {
      const back = gridToLatLon(latLonToGrid(p))!;
      expect(Math.abs(back.lat - p.lat)).toBeLessThan(0.03);
      expect(Math.abs(back.lon - p.lon)).toBeLessThan(0.05);
    }
  });
});
