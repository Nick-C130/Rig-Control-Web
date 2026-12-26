// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { registerSotaSpots, toSotaSpots } from "./sotaSpots.ts";

const upstream = {
  id: "e6f5b517162b5521de46",
  dx_call: "VK2ABC/P",
  freq: 14285000,
  mode: "USB",
  time: 1798278244.7,
  qrt: false,
  activity_refs: [{ activity: "SOTA", id: "VK2/ST-001", latitude: -36.4, longitude: 148.2 }],
};

describe("SOTA spots from Spothole", () => {
  it("maps to the shape the SOTA table reads, and drops unusable rows", () => {
    const spots = toSotaSpots([upstream, { ...upstream, qrt: true }, { ...upstream, activity_refs: [] }, null]);
    expect(spots).toEqual([{
      id: 0xe6f5b517162b,
      activatorCallsign: "VK2ABC/P",
      frequency: "14.285",
      mode: "SSB",
      associationCode: "VK2",
      summitCode: "ST-001",
      timeStamp: "2026-12-26T09:44:04.700",
      latitude: -36.4,
      longitude: 148.2,
    }]);
    expect(toSotaSpots({ error: "nope" })).toEqual([]);
  });

  it("names the software and asks upstream at most once a minute", async () => {
    let handler: any;
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, json: async () => [upstream] });
    registerSotaSpots({ get: (_path: string, h: unknown) => { handler = h; } } as any, "1.2.3", fetchImpl);
    const res = { json: vi.fn(), status: vi.fn().mockReturnThis() };
    await handler({}, res);
    await handler({}, res);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][1].headers["User-Agent"]).toBe("RigControlWeb/1.2.3");
    expect(res.json).toHaveBeenLastCalledWith([expect.objectContaining({ summitCode: "ST-001" })]);
  });
});
