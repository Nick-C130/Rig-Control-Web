// @vitest-environment node
import { describe, it, expect } from "vitest";
import { DXCC_PREFIXES } from "../dxccPrefixes";
import { COUNTRY_CENTRES, approximateLocation, fitView, placeContact } from "./contactMap";
import { gridToLatLon, mapX } from "./propagation";

const sydney = gridToLatLon("QF56")!;

describe("contact map", () => {
  it("places by grid, else roughly by callsign", () => {
    expect(placeContact("VK3XYZ", "QF22")).toMatchObject({ approximate: false });
    expect(placeContact("VK6ABC/P", "")).toMatchObject({ approximate: true, at: { lon: 117.5 } });
    expect(placeContact("ZL1AA", "nonsense")?.at.lat).toBeLessThan(-30);
    expect(placeContact("???", "")).toBeNull();
    expect(approximateLocation("JA1ABC")?.lon).toBe(138);
  });

  it("only lists countries the prefix table can return", () => {
    const known = new Set(DXCC_PREFIXES.map((p) => p.country));
    expect(Object.keys(COUNTRY_CENTRES).filter((c) => !known.has(c))).toEqual([]);
  });

  it("zooms to a short path, and keeps every end inside a wider view", () => {
    const near = fitView(sydney, [gridToLatLon("QF55")!]);
    expect(near.width).toBeLessThan(10);
    const ends = [approximateLocation("VK6ABC")!, approximateLocation("W1AW")!];
    const wide = fitView(sydney, ends);
    expect(wide.width).toBeGreaterThan(near.width);
    for (const end of ends) {
      const x = mapX(end.lon, sydney.lon);
      expect(x).toBeGreaterThanOrEqual(wide.x);
      expect(x).toBeLessThanOrEqual(wide.x + wide.width);
    }
  });

  it("shows the world when there is nothing to fit", () => {
    expect(fitView(null, [])).toEqual({ x: 0, y: 0, width: 360, height: 180 });
  });
});
