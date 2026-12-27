import { describe, expect, it } from "vitest";
import { latLonToGrid, shapePath, toKm } from "./parkMap";
import { gridToLatLon } from "./propagation";

describe("park map geometry", () => {
  it("puts north up and east right, in kilometres", () => {
    const at = toKm({ lat: -33, lon: 151 }, -32, 152);
    expect(at.x).toBeCloseTo(93.4, 0);
    expect(at.y).toBeCloseTo(-110.6, 0);
  });

  it("names the grid square that holds a point", () => {
    const grid = latLonToGrid({ lat: -33.87, lon: 151.21 });
    expect(grid.slice(0, 4)).toBe("QF56");
    expect(Math.abs(gridToLatLon(grid)!.lat + 33.87)).toBeLessThan(1 / 24);
  });

  it("closes every ring of a shape", () => {
    expect(shapePath({ lat: 0, lon: 0 }, [[[0, 0], [1, 0], [0, 0]]])).toMatch(/^M.*L.*Z$/);
  });
});
