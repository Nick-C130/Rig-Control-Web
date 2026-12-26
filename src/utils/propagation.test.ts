import { describe, it, expect } from "vitest";
import {
  bandCondition, gridToLatLon, normalizeCall, normalizeGrid, isDaylight, distanceKm,
  greatCirclePath, mapX, pskTopics, parsePskSpot, matchesScope, remoteEnd,
} from "./propagation";
import type { SolarData } from "../types/solar";

const solar = { hfBands: [{ name: "30m-20m", day: "Good", night: "Poor" }] } as SolarData;

describe("bandCondition", () => {
  it("reads the hamqsl pair that holds the band", () => {
    expect(bandCondition(solar, "20m", true)).toBe("Good");
    expect(bandCondition(solar, "30m", false)).toBe("Poor");
  });

  it("is null for bands hamqsl doesn't rate, and without data", () => {
    expect(bandCondition(solar, "160m", true)).toBeNull();
    expect(bandCondition(solar, "40m", true)).toBeNull();
    expect(bandCondition(null, "20m", true)).toBeNull();
  });
});

describe("station input", () => {
  it("validates grids", () => {
    expect(normalizeGrid(" qf56od ")).toBe("QF56OD");
    expect(normalizeGrid("QF5")).toBeNull();
    expect(normalizeGrid("ZZ99")).toBeNull();
  });

  it("validates callsigns and refuses topic wildcards", () => {
    expect(normalizeCall("vk2abc/p")).toBe("VK2ABC/P");
    expect(normalizeCall("ADMIN")).toBeNull();
    expect(normalizeCall("VK2+")).toBeNull();
    expect(normalizeCall("VK2#")).toBeNull();
  });

  it("converts grids to the centre of the square", () => {
    expect(gridToLatLon("QF56")).toEqual({ lat: -33.5, lon: 151 });
    const six = gridToLatLon("QF56od")!;
    expect(six.lat).toBeCloseTo(-33.854, 2);
    expect(six.lon).toBeCloseTo(151.208, 2);
  });
});

describe("geometry", () => {
  const sydney = { lat: -33.9, lon: 151.2 };

  it("knows day from night in Sydney", () => {
    expect(isDaylight(sydney, new Date("2026-12-26T02:00:00Z"))).toBe(true); // 1 pm local
    expect(isDaylight(sydney, new Date("2026-12-26T14:00:00Z"))).toBe(false); // 1 am local
  });

  it("measures distance", () => {
    expect(distanceKm(sydney, { lat: 51.5, lon: -0.1 })).toBeGreaterThan(16900);
    expect(distanceKm(sydney, { lat: 51.5, lon: -0.1 })).toBeLessThan(17100);
  });

  it("centres the map and breaks paths at the edge", () => {
    expect(mapX(151, 151)).toBe(180);
    // Sydney to London on a Greenwich-centred map does not wrap; on a
    // map centred near the antimeridian it does.
    expect(greatCirclePath(sydney, { lat: 51.5, lon: -0.1 }, 0).match(/M/g)).toHaveLength(1);
    expect(greatCirclePath({ lat: 0, lon: 10 }, { lat: 0, lon: -10 }, 180).match(/M/g)).toHaveLength(2);
  });
});

describe("PSK Reporter feed", () => {
  const station = { call: "VK2ABC/P", grid: "QF56OD" };
  const payload = JSON.stringify({
    sq: 7, f: 14074123, md: "FT8", rp: -12, t: 1_800_000_000, b: "20m",
    sc: "VK2ABC/P", sl: "QF56od", rc: "JA1XYZ", rl: "PM95",
  });

  it("subscribes to both ends for call and 4-character grid", () => {
    expect(pskTopics(station)).toEqual([
      "pskr/filter/v2/+/+/VK2ABC.P/#",
      "pskr/filter/v2/+/+/+/VK2ABC.P/#",
      "pskr/filter/v2/+/+/+/+/QF56/#",
      "pskr/filter/v2/+/+/+/+/+/QF56/#",
    ]);
    expect(pskTopics({ call: null, grid: null })).toEqual([]);
  });

  it("parses a spot and picks the far end", () => {
    const spot = parsePskSpot(payload, 1_900_000_000_000)!;
    expect(spot).toMatchObject({ id: "7", band: "20m", snr: -12, time: 1_800_000_000_000 });
    expect(remoteEnd(spot, station)).toEqual({ call: "JA1XYZ", grid: "PM95", outbound: true });
    expect(matchesScope(spot, station, "mine")).toBe(true);
    expect(matchesScope(spot, station, "out")).toBe(true);
    expect(matchesScope(spot, station, "in")).toBe(false);
  });

  it("clamps future timestamps and rejects junk", () => {
    expect(parsePskSpot(payload, 1000)!.time).toBe(1000);
    expect(parsePskSpot("not json")).toBeNull();
    expect(parsePskSpot("null")).toBeNull();
    expect(parsePskSpot("{}")).toBeNull();
  });
});
