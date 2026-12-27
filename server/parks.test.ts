import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import {
  createParks, distanceToShapeKm, matchBoundaries, parseAreas, parseParkList, searchParks,
  type Park, type ProtectedArea, type Shape,
} from "./parks";

const square = (lon: number, lat: number, half = 0.02): Shape =>
  [[[lon - half, lat - half], [lon + half, lat - half], [lon + half, lat + half], [lon - half, lat + half], [lon - half, lat - half]]];

const park = (ref: string, name: string, lon = 151, lat = -33.5, state = "NSW"): Park => ({ ref, name, lat, lon, state });
const area = (name: string, type: string, lon = 151, lat = -33.5, state = "NSW"): ProtectedArea =>
  ({ name, type, state, shapes: [square(lon, lat)] });

describe("distanceToShapeKm", () => {
  it("is zero inside, measured outside, and counts holes as outside", () => {
    const shape = square(151, -33.5);
    expect(distanceToShapeKm({ lat: -33.5, lon: 151 }, shape)).toBe(0);
    expect(distanceToShapeKm({ lat: -33.5, lon: 151.03 }, shape)).toBeCloseTo(0.93, 1);
    expect(distanceToShapeKm({ lat: -33.5, lon: 151 }, [shape[0], square(151, -33.5, 0.01)[0]])).toBeGreaterThan(0.5);
  });
});

describe("matchBoundaries", () => {
  it("matches the name with its reserve type, at the pin", () => {
    const found = matchBoundaries([park("AU-1001", "Bruce Ridge Nature Reserve")], [area("Bruce Ridge", "Nature Reserve")]);
    expect(found["AU-1001"].shapes).toHaveLength(1);
    expect(found["AU-1001"].box).toEqual([150.98, -33.52, 151.02, -33.48]);
  });

  it("gives no border for another kind of reserve, a far one or another state", () => {
    const p = [park("AU-1001", "Bruce Ridge State Forest")];
    expect(matchBoundaries(p, [area("Bruce Ridge", "Nature Reserve")])).toEqual({});
    const np = [park("AU-1002", "Kosi National Park")];
    expect(matchBoundaries(np, [area("Kosi", "National Park", 152)])).toEqual({});
    expect(matchBoundaries(np, [area("Kosi", "National Park", 151, -33.5, "VIC")])).toEqual({});
  });

  it("refuses a bare name shared by two kinds of reserve", () => {
    const areas = [area("Wombat", "National Park"), area("Wombat", "Nature Reserve")];
    expect(matchBoundaries([park("AU-1003", "Wombat")], areas)).toEqual({});
  });

  it("reads Victoria's abbreviations and POTA's Nature Park", () => {
    const found = matchBoundaries(
      [park("AU-1005", "Selby Bushland Reserve"), park("AU-1006", "Lion Island Nature Park")],
      [area("Selby G193 B.R.", "Natural Features Reserve"), area("Lion Island", "Nature Reserve")],
    );
    expect(Object.keys(found)).toEqual(["AU-1005", "AU-1006"]);
    const coded = matchBoundaries([park("AU-1007", "Eltham G136 Bushland Reserve")], [area("Eltham G136 B.R.", "Natural Features Reserve")]);
    expect(Object.keys(coded)).toEqual(["AU-1007"]);
  });

  it("joins the parts of one park", () => {
    const areas = [area("Mulanggari", "Nature Reserve"), area("Mulanggari", "Nature Reserve", 151.03)];
    expect(matchBoundaries([park("AU-1004", "Mulanggari Nature Reserve")], areas)["AU-1004"].shapes).toHaveLength(2);
  });
});

describe("parsing", () => {
  it("reads POTA parks and drops ones with no position", () => {
    expect(parseParkList([
      { reference: "AU-0002", name: "A", latitude: -16, longitude: 149, locationDesc: "AU-WA,AU-SA" },
      { reference: "AU-0003", name: "B", latitude: null, longitude: null },
    ])).toEqual([{ ref: "AU-0002", name: "A", lat: -16, lon: 149, state: "WA,SA" }]);
  });

  it("reads single and multi-part GeoJSON", () => {
    const ring = square(151, -33.5)[0];
    const areas = parseAreas({ features: [
      { geometry: { type: "MultiPolygon", coordinates: [[ring], [ring]] }, properties: { NAME: "A", TYPE: "National Park", STATE: "NSW" } },
      { geometry: null, properties: {} },
    ] });
    expect(areas).toHaveLength(1);
    expect(areas[0].shapes).toHaveLength(2);
  });
});

describe("searchParks", () => {
  const parks = [park("AU-0001", "Royal National Park", 151), park("AU-0002", "Royal National Park", 145)];
  it("matches word starts, nearest first, and waits for three letters", () => {
    expect(searchParks(parks, "roy nat", { lat: -33.5, lon: 145 }).map((p) => p.ref)).toEqual(["AU-0002", "AU-0001"]);
    expect(searchParks(parks, "ro", null)).toEqual([]);
    expect(searchParks(parks, "oyal", null)).toEqual([]);
  });
});

describe("downloads", () => {
  let dir: string;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "parks-")); });
  afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

  const ctx = { authenticatedSockets: new Map(), io: {} } as any;
  const feature = (name: string, lon: number) => ({
    properties: { NAME: name, TYPE: "National Park", STATE: "NSW" },
    geometry: { type: "Polygon", coordinates: square(lon, -33.5) },
  });
  const json = (body: unknown) => ({ ok: true, json: async () => body }) as Response;
  const list = [{ reference: "AU-0001", name: "Royal National Park", latitude: -33.5, longitude: 151, locationDesc: "AU-NSW" }];

  it("pages through the borders, keeps them for the next run and works offline", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(json(list))
      .mockResolvedValueOnce(json({ features: [feature("Elsewhere", 151.5)], exceededTransferLimit: true }))
      .mockResolvedValueOnce(json({ features: [feature("Royal", 151)] }))
      .mockResolvedValueOnce(json({ features: [] }));
    const parks = createParks(ctx, dir, fetch as any);
    await parks.downloadList();
    expect(await parks.downloadBorders("AU-0001", 50)).toMatchObject({ parks: 1, matched: 1 });
    expect((fetch.mock.calls[2][1].body as URLSearchParams).get("resultOffset")).toBe("1");

    const offline = createParks(ctx, dir, (() => { throw new Error("offline"); }) as any);
    expect(offline.map({ lat: -33.5, lon: 151 }, 20)[0].shapes).toHaveLength(1);
    expect(offline.state()).toMatchObject({ count: 1, borderCount: 1 });
  });

  it("keeps what it has when a download fails", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json(list)).mockRejectedValueOnce(new Error("down"));
    const parks = createParks(ctx, dir, fetch as any);
    await parks.downloadList();
    await expect(parks.downloadList()).rejects.toThrow("online");
    expect(parks.state()).toMatchObject({ count: 1, busy: "" });
  });
});
