// @vitest-environment node
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { AddressInfo } from "net";
import { createLogbook } from "./logbook.ts";
import { normalizeWavelogUrl } from "./wavelog.ts";

// A stand-in for Wavelog's API v2, plus just enough of a socket to drive the handlers.
let dir: string;
let server: http.Server;
let base: string;
let requests: Array<{ method: string; path: string; auth?: string; body: any }>;
let respond: (path: string) => { status: number; body: unknown };

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcw-log-"));
  requests = [];
  respond = () => ({ status: 201, body: { data: { imported: 1, skipped: 0 } } });
  server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      requests.push({ method: req.method!, path: req.url!, auth: req.headers.authorization, body: raw ? JSON.parse(raw) : null });
      const { status, body } = respond(req.url!);
      res.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await new Promise((r) => server.close(r));
  fs.rmSync(dir, { recursive: true, force: true });
});

function setup(role: "admin" | "regular" = "admin") {
  const ctx: any = {
    authenticatedSockets: new Map([["s1", { role }]]),
    io: { to: () => ({ emit: () => {} }) },
    isConnected: true,
    powerState: "on",
    lastStatus: { frequency: "14285000", mode: "USB", timestamp: 1 },
  };
  const logbook = createLogbook(ctx, dir);
  const handlers = new Map<string, Function>();
  logbook.register({ id: "s1", on: (e: string, fn: Function) => handlers.set(e, fn) } as any);
  const send = (event: string, data: unknown = {}) => new Promise<any>((resolve) => handlers.get(event)!(data, resolve));
  return { ctx, logbook, send };
}

const contact = { call: "vk3xyz", freqHz: 14_285_000, logMode: "USB", rstSent: "59", rstRcvd: "59" };
const configure = (send: ReturnType<typeof setup>["send"]) =>
  send("wavelog:set-config", { url: `${base}/index.php/`, token: "wl2_secret", stationProfileId: 3 });
const settle = () => new Promise((r) => setTimeout(r, 100));

describe("logbook", () => {
  it("logs offline, persists, and never sends the token to the browser", async () => {
    const { send } = setup();
    await send("log:set-station", { stationCallsign: "vk2abc", myPark: "au-0001" });
    expect((await send("log:add", contact)).ok).toBe(true);
    await configure(send);
    await settle();

    const reloaded = setup().send;
    const state = await reloaded("log:get");
    expect(state.qsos[0]).toMatchObject({ call: "VK3XYZ", band: "20m", myPark: "AU-0001", sync: "synced" });
    expect(state.activation).toMatchObject({ park: "AU-0001", count: 1 });
    expect(JSON.stringify(state)).not.toContain("wl2_secret");
  });

  it("queues while Wavelog is unreachable and uploads later, once", async () => {
    const { send, logbook } = setup();
    await send("log:set-station", { stationCallsign: "VK2ABC" });
    respond = () => ({ status: 503, body: {} });
    await configure(send);
    await send("log:add", contact);
    await settle();
    expect((await send("log:get")).wavelog).toMatchObject({ pending: 1, failed: 0 });

    requests = [];
    respond = () => ({ status: 201, body: { data: { imported: 0, skipped: 1 } } }); // already there
    await logbook.syncNow();
    await logbook.syncNow();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ path: "/index.php/api/v2/qso", auth: "Bearer wl2_secret" });
    expect(requests[0].body).toMatchObject({ import_type: "adif", station_profile_id: 3 });
    expect(requests[0].body.adif).toContain("<CALL:6>VK3XYZ");
    expect((await send("log:get")).wavelog).toMatchObject({ pending: 0, syncError: "" });
  });

  it("marks a QSO Wavelog rejects, and retries it on request", async () => {
    const { send } = setup();
    await send("log:set-station", { stationCallsign: "VK2ABC" });
    respond = () => ({ status: 400, body: { error: { code: "validation_error", message: "bad band" } } });
    await configure(send);
    await send("log:add", contact);
    await settle();
    expect((await send("log:get")).qsos[0]).toMatchObject({ sync: "error", syncError: "bad band" });

    respond = () => ({ status: 201, body: { data: { imported: 1 } } });
    await send("log:sync-now", { retryFailed: true });
    expect((await send("log:get")).qsos[0].sync).toBe("synced");
  });

  it("flags edits after upload and keeps deleted QSOs in the file", async () => {
    const { send } = setup();
    await send("log:set-station", { stationCallsign: "VK2ABC" });
    await configure(send);
    const { id } = await send("log:add", contact);
    await settle();
    await send("log:update", { id, rstRcvd: "44" });
    expect((await send("log:get")).qsos[0]).toMatchObject({ rstRcvd: "44", mode: "SSB", changedSinceSync: true });
    await send("log:delete", { id });
    expect((await send("log:get")).qsos).toEqual([]);
    expect(JSON.parse(fs.readFileSync(path.join(dir, "logbook.json"), "utf-8")).qsos[0].deleted).toBe(true);
  });

  it("recovers from a damaged log file without destroying it", async () => {
    const { send } = setup();
    await send("log:set-station", { stationCallsign: "VK2ABC" });
    await send("log:add", contact);
    await send("log:add", { ...contact, call: "VK4AAA" });
    fs.writeFileSync(path.join(dir, "logbook.json"), "{ half");
    const state = await setup().send("log:get");
    expect(state.qsos.map((q: any) => q.call)).toEqual(["VK3XYZ"]); // the backup is one save behind
    expect(fs.readdirSync(dir).some((f) => f.includes(".corrupt-"))).toBe(true);
  });

  it("stamps each QSO with the grid at the time and reports station changes", async () => {
    const { send, logbook } = setup();
    const seen: string[] = [];
    logbook.onStationChange((s) => seen.push(s.myGrid));
    await send("log:set-station", { stationCallsign: "VK2ABC", myGrid: "qf56" });
    await send("log:add", contact);
    await send("log:set-station", { myGrid: "QF22" });
    await send("log:set-station", { myGrid: "QF22" }); // unchanged: no event
    await send("log:add", { ...contact, call: "VK4AAA" });
    expect((await send("log:get")).qsos.map((q: any) => q.myGrid)).toEqual(["QF56", "QF22"]);
    expect(logbook.getStation().myGrid).toBe("QF22");
    expect(seen).toEqual(["QF56", "QF22"]);
  });

  it("fills park, grid and callsign from a saved location", async () => {
    const { send } = setup();
    await send("log:set-station", { stationCallsign: "VK2ABC/P", myGrid: "QF56", myPark: "AU-0001", myState: "NSW" });
    await send("log:save-location", { name: "Royal NP" });
    await send("log:set-station", { stationCallsign: "VK2ABC", myGrid: "QF55", myPark: "" });
    let state = await send("log:get");
    expect(state.station.locationKey).toBe("");

    await send("log:select-location", { key: state.locations[0].key });
    state = await setup().send("log:get"); // survives a restart
    expect(state.station).toMatchObject({
      stationCallsign: "VK2ABC/P", myGrid: "QF56", myPark: "AU-0001", locationKey: state.locations[0].key,
    });
    await send("log:delete-location", { key: state.locations[0].key });
    expect((await send("log:get")).locations).toEqual([]);
  });

  it("offers Wavelog's station locations and uploads to the chosen one, even offline", async () => {
    const station = {
      id: 7, name: "Blue Mountains", callsign: "vk2abc/p", gridsquare: "QF56EG,QF56EH", pota: "AU-0002", state: "nsw",
    };
    respond = (url) => url.endsWith("/token")
      ? { status: 200, body: { data: { scopes: ["station:read", "station:write", "qso:write", "radio:write", "lookup:read"] } } }
      : url.endsWith("/station")
        ? { status: 200, body: { data: [station] } }
        : { status: 201, body: { data: { imported: 1 } } };
    const { send } = setup();
    await send("wavelog:set-config", { url: base, token: "wl2_secret" });
    await settle();

    respond = () => ({ status: 503, body: {} });
    const offline = setup().send;
    expect((await offline("log:select-location", { key: "wavelog:7" })).ok).toBe(true);
    const state = await offline("log:get");
    expect(state.station).toMatchObject({
      stationCallsign: "VK2ABC/P", myGrid: "QF56EG", myPark: "AU-0002", myState: "NSW",
    });
    expect(state.wavelog.stationProfileId).toBe(7);

    respond = () => ({ status: 201, body: { data: { imported: 1 } } });
    requests = [];
    await offline("log:add", contact);
    await settle();
    const [upload] = requests.filter((r) => r.path.endsWith("/qso"));
    expect(upload.body.station_profile_id).toBe(7);
    expect(upload.body.adif).toContain("<MY_GRIDSQUARE:6>QF56EG");
  });

  it("makes the picked location Wavelog's active one, retrying until Wavelog is reachable", async () => {
    const station = { id: 7, name: "Park", callsign: "VK2ABC", gridsquare: "QF56", pota: "", state: "" };
    const online = (url: string) => url.endsWith("/token")
      ? { status: 200, body: { data: { scopes: ["station:read"] } } }
      : { status: 200, body: { data: url.endsWith("/station") ? [station] : station } };
    respond = online;
    const { send } = setup();
    await send("wavelog:set-config", { url: base, token: "wl2_secret" });
    await settle();

    respond = () => ({ status: 503, body: {} });
    requests = [];
    await send("log:select-location", { key: "wavelog:7" });
    await settle();
    expect((await send("log:get")).wavelog.stationError).toMatch(/not switched/);

    respond = online;
    requests = [];
    const restarted = setup(); // the pick survives a restart
    await restarted.logbook.activateStation();
    await restarted.logbook.activateStation();
    expect(requests).toMatchObject([
      { method: "PATCH", path: "/index.php/api/v2/station/7", body: { set_active: true } },
    ]);
    expect((await restarted.send("log:get")).wavelog.stationError).toBe("");
  });

  it("switches from the setup list too, and gives up when the token may not", async () => {
    respond = () => ({ status: 403, body: { error: { code: "insufficient_scope", message: "missing station:write" } } });
    const { send, logbook } = setup();
    await configure(send);
    await settle();
    await logbook.activateStation(Date.now() + 3_600_000);
    expect(requests.filter((r) => r.method === "PATCH")).toHaveLength(1);
    expect((await send("log:get")).wavelog.stationError).toMatch(/missing station:write/);
  });

  it("rejects bad input", async () => {
    const { send } = setup();
    expect((await send("log:add", contact)).error).toMatch(/station callsign/);
    await send("log:set-station", { stationCallsign: "VK2ABC" });
    expect((await send("log:add", { ...contact, call: "hello" })).error).toMatch(/callsign/);
    expect((await send("log:add", { ...contact, freqHz: 13_000_000 })).error).toMatch(/band/);
    expect((await send("log:set-station", { myPark: "nope" })).ok).toBe(false);
  });

  it("limits Wavelog settings to admins and drops the token when the server changes", async () => {
    expect((await setup("regular").send("wavelog:set-config", { url: base })).ok).toBe(false);
    const { send } = setup();
    await configure(send);
    await send("wavelog:set-config", { url: "https://elsewhere.example" });
    expect((await send("log:get")).wavelog.hasToken).toBe(false);
  });

  it("pushes radio state on change and as a heartbeat only", async () => {
    const { ctx, send, logbook } = setup();
    await configure(send);
    await logbook.pushRadio(1_000);
    await logbook.pushRadio(3_000);
    ctx.lastStatus = { frequency: "7090000", mode: "LSB", timestamp: 2 };
    await logbook.pushRadio(5_000);
    await logbook.pushRadio(70_000);
    ctx.isConnected = false;
    await logbook.pushRadio(200_000);
    const radio = requests.filter((r) => r.path.endsWith("/radio")).map((r) => r.body.frequency);
    expect(radio).toEqual([14_285_000, 7_090_000, 7_090_000]);
  });

  it("normalizes the address however it was pasted", () => {
    expect(normalizeWavelogUrl("log.example.com/index.php/dashboard")).toBe("https://log.example.com");
    expect(normalizeWavelogUrl("http://192.168.1.5/wavelog/")).toBe("http://192.168.1.5/wavelog");
  });
});
