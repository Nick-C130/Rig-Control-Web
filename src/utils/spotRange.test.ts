// @vitest-environment node
import { describe, it, expect } from "vitest";
import { formatRange, sortByRange, spotRange } from "./spotRange";
import { gridToLatLon } from "./propagation";

const sydney = gridToLatLon("QF56")!;

describe("spot range", () => {
  it("uses coordinates, then grid, then a rough position from the callsign", () => {
    const exact = spotRange(sydney, { call: "VK3XYZ", latitude: -37.8, longitude: 145 })!;
    expect(exact.approximate).toBe(false);
    expect(exact.km).toBeGreaterThan(600);
    expect(exact.km).toBeLessThan(900);
    expect(spotRange(sydney, { call: "VK3XYZ", latitude: 0, longitude: 0, grid: "QF22" })!.approximate).toBe(false);
    const rough = spotRange(sydney, { call: "W1AW" })!;
    expect(rough.approximate).toBe(true);
    expect(formatRange(rough)).toMatch(/^~\d+ km$/);
  });

  it("has no range without my location or any clue to theirs", () => {
    expect(spotRange(null, { call: "VK3XYZ" })).toBeNull();
    expect(spotRange(sydney, { call: "???" })).toBeNull();
    expect(formatRange(null)).toBe("–");
  });

  it("sorts by range with unknowns last, and newest first on ties", () => {
    const spots = [{ id: "unknown-old", km: null, t: 1 }, { id: "far", km: 900, t: 1 }, { id: "unknown-new", km: null, t: 2 }, { id: "near", km: 10, t: 1 }];
    const range = (s: (typeof spots)[number]) => (s.km === null ? null : { km: s.km, approximate: false });
    const order = (dir: "asc" | "desc") => sortByRange(spots, range, (s) => s.t, dir).map((s) => s.id);
    expect(order("asc")).toEqual(["near", "far", "unknown-new", "unknown-old"]);
    expect(order("desc")).toEqual(["far", "near", "unknown-new", "unknown-old"]);
  });
});
