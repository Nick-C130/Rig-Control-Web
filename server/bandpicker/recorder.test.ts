// @vitest-environment node
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createBandPicker, ft8Band, readSession, MAX_SESSION_MS, VK_FT8_TOPIC } from "./recorder.ts";
import type { PskHandlers, PskSpot } from "../pskReporter.ts";

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcw-bp-"));
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 26, 9) });
});
afterEach(() => {
  vi.useRealTimers();
  fs.rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const ctx: any = {
    authenticatedSockets: new Map([["s1", {}]]),
    io: { to: () => ({ emit: () => {} }) },
    isConnected: true,
    lastStatus: { ptt: false, frequency: "14074000" },
  };
  const station = { stationCallsign: "VK2ABC/P", myGrid: "QF56ab", txPower: "20" };
  let changed = () => {};
  const feed = { topics: [] as string[], handlers: null as PskHandlers | null, stopped: 0 };
  const picker = createBandPicker(
    ctx, dir,
    { getStation: () => ({ ...station }), onStationChange: l => { changed = () => l(); return () => {}; } },
    (topics, handlers) => {
      feed.topics = topics;
      feed.handlers = handlers;
      return () => { feed.stopped++; };
    },
  );
  const handlers = new Map<string, Function>();
  picker.register({ id: "s1", on: (e: string, fn: Function) => handlers.set(e, fn) } as any);
  const send = (event: string, data?: unknown): any => {
    let reply: unknown;
    handlers.get(event)!(data, (r: unknown) => { reply = r; });
    return reply;
  };
  const records = () => fs.readdirSync(path.join(dir, "bandpicker"))
    .flatMap(f => readSession(path.join(dir, "bandpicker", f)));
  return { ctx, station, feed, picker, send, records, changeStation: () => changed() };
}

const dipole = { antenna: "dipole", hang: "8 m, north-south", powerW: 20 };
const spot = (over: Partial<PskSpot>): PskSpot => ({
  id: "1", band: "20m", mode: "FT8", snr: -10, freq: 14_074_000, time: Date.now(), txTime: null,
  senderCall: "VK2ABC/P", senderGrid: "QF56", senderDxcc: 150,
  receiverCall: "VK3XX", receiverGrid: "QF22", receiverDxcc: 150, ...over,
});

describe("band picker recorder", () => {
  it("does nothing until started, then watches the station and Australian FT8", () => {
    const t = setup();
    expect(t.feed.handlers).toBeNull();
    expect(t.send("bandpicker:start", dipole)).toEqual({ ok: true });
    expect(t.feed.topics).toContain(VK_FT8_TOPIC);
    expect(t.feed.topics).toContain("pskr/filter/v2/+/+/VK2ABC.P/#");
    expect(t.send("bandpicker:start", dipole)).toMatchObject({ ok: false });
    t.send("bandpicker:stop");
    expect(t.feed.stopped).toBe(1);
    expect(t.records().map(r => r.k)).toEqual(["start", "end"]);
  });

  it("asks for an antenna, power, callsign and grid", () => {
    const t = setup();
    expect(t.send("bandpicker:start", { antenna: "loop", powerW: 20 }).ok).toBe(false);
    expect(t.send("bandpicker:start", { antenna: "dipole", powerW: 0 }).ok).toBe(false);
    t.station.myGrid = "";
    expect(t.send("bandpicker:start", dipole).error).toMatch(/grid/);
    t.station.stationCallsign = "";
    expect(t.send("bandpicker:start", dipole).error).toMatch(/callsign/);
  });

  it("keeps neighbors and reports of me, and drops far-off senders", () => {
    const t = setup();
    t.send("bandpicker:start", dipole);
    t.feed.handlers!.onSpot(spot({ id: "a" }));
    t.feed.handlers!.onSpot(spot({ id: "b", senderCall: "VK2NEAR", senderGrid: "QF55" }));
    t.feed.handlers!.onSpot(spot({ id: "c", senderCall: "VK6FAR", senderGrid: "OF78" }));
    expect(t.records().filter(r => r.k === "spot")).toHaveLength(2);
    expect(t.send("bandpicker:get").state.recording).toMatchObject({ reportsOfMe: 1, nearbyReports: 1 });
  });

  it("notes FT8 transmissions but not voice overs, and never keys the radio", () => {
    const t = setup();
    t.send("bandpicker:start", dipole);
    const over = (frequency: string) => {
      t.ctx.lastStatus = Object.freeze({ ptt: true, frequency });
      vi.advanceTimersByTime(13_000);
      t.ctx.lastStatus = Object.freeze({ ptt: false, frequency });
      vi.advanceTimersByTime(2000);
    };
    over("14074000");
    over("14250000");
    expect(t.records().filter(r => r.k === "tx")).toEqual([expect.objectContaining({ band: "20m" })]);
    expect(t.send("bandpicker:get").state.recording.transmissions).toBe(1);
  });

  it("follows a change of grid or antenna, and stops on a change of callsign", () => {
    const t = setup();
    t.send("bandpicker:start", dipole);
    t.station.myGrid = "QF44";
    t.changeStation();
    t.send("bandpicker:setup", { ...dipole, antenna: "efhw" });
    t.station.stationCallsign = "VK1ZZ";
    t.changeStation();
    expect(t.records().map(r => r.k)).toEqual(["start", "grid", "setup", "end"]);
    expect(t.send("bandpicker:get").state.notice).toMatch(/callsign/);
  });

  it("stops by itself if left running", () => {
    const t = setup();
    t.send("bandpicker:start", dipole);
    vi.advanceTimersByTime(MAX_SESSION_MS + 2000);
    expect(t.feed.stopped).toBe(1);
    expect(t.send("bandpicker:get").state.recording).toBeNull();
  });

  it("remembers the last antenna, summarizes and deletes sessions", () => {
    const t = setup();
    t.send("bandpicker:start", { antenna: "efhw", hang: "sloper", powerW: 10 });
    t.send("bandpicker:stop");
    const state = t.send("bandpicker:get").state;
    expect(state.lastSetup).toEqual({ antenna: "efhw", hang: "sloper", powerW: 10 });
    expect(t.send("bandpicker:summary", {}).summary.setups).toHaveLength(1);
    expect(t.send("bandpicker:delete", { id: "../../x" }).ok).toBe(false);
    expect(t.send("bandpicker:delete", { id: state.sessions[0].id })).toEqual({ ok: true });
    expect(t.send("bandpicker:get").state.sessions).toEqual([]);
  });

  it("reads past a half-written line", () => {
    const file = path.join(dir, "x.jsonl");
    fs.writeFileSync(file, '{"k":"feed","at":1,"up":true}\n{"k":"spo');
    expect(readSession(file)).toHaveLength(1);
  });

  it("refuses a socket that isn't signed in", () => {
    const t = setup();
    t.ctx.authenticatedSockets.clear();
    expect(t.send("bandpicker:start", dipole)).toMatchObject({ ok: false });
    expect(t.feed.handlers).toBeNull();
  });

  it("maps FT8 dial frequencies to bands", () => {
    expect(ft8Band(7_074_500)).toBe("40m");
    expect(ft8Band(7_100_000)).toBeNull();
  });
});
