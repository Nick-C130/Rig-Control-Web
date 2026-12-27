import { describe, it, expect, vi } from "vitest";
import { createTestContext, createServerSocket } from "../tests/helpers/serverContext.ts";
import { parseScanRequest, registerScanHandlers, runScan, stopScan, type ScanJob } from "./scan.ts";

const radio = vi.hoisted(() => ({
  hz: 7_080_000, ptt: "0", cacheMs: 1000, sent: [] as string[],
  strength: (_hz: number): number => -54,
  onSet: (_hz: number) => {},
}));

vi.mock("./rigComm.ts", () => ({
  sendToRig: async (_ctx: unknown, cmd: string) => {
    radio.sent.push(cmd);
    if (cmd === "get_cache") return String(radio.cacheMs);
    if (cmd.startsWith("set_cache ")) { radio.cacheMs = Number(cmd.slice(10)); return ""; }
    if (cmd === "t") return radio.ptt;
    if (cmd === "f") return String(radio.hz);
    if (cmd.startsWith("F ")) { radio.hz = Number(cmd.slice(2)); radio.onSet(radio.hz); return ""; }
    throw new Error(cmd);
  },
  readSMeter: async () => String(radio.strength(radio.hz)),
}));

function setup(job: Partial<ScanJob> = {}) {
  Object.assign(radio, { hz: 7_080_000, ptt: "0", cacheMs: 1000, sent: [], strength: () => -54, onSet: () => {} });
  const { ctx, emitted } = createTestContext({ isConnected: true });
  ctx.scan = { owner: "socket-1", from: 7_080_000, to: 7_090_000, step: 1000, direction: 1, threshold: -24, hz: 0, ...job };
  const ended = () => emitted.filter((e) => e.event === "scan:state").map((e) => e.args[0].ended).filter(Boolean);
  const tunes = () => radio.sent.filter((c) => c.startsWith("F ")).map((c) => Number(c.slice(2)));
  return { ctx, emitted, ended, tunes };
}

describe("band scan", () => {
  it("stops on the strongest step of a signal", async () => {
    const { ctx, ended } = setup();
    const levels: Record<number, number> = { 7_083_000: -18, 7_084_000: -6, 7_085_000: -12 };
    radio.strength = (hz) => levels[hz] ?? -54;
    await runScan(ctx, ctx.scan!, 0);
    expect(radio.hz).toBe(7_084_000);
    expect(ctx.scan).toBeNull();
    expect(ended()).toEqual(["signal"]);
  });

  it("turns round at the end of the range", async () => {
    const { ctx, tunes } = setup({ to: 7_082_000 });
    radio.onSet = () => { if (tunes().length === 5) stopScan(ctx); };
    await runScan(ctx, ctx.scan!, 0);
    expect(tunes()).toEqual([7_081_000, 7_082_000, 7_081_000, 7_080_000, 7_081_000]);
  });

  it("leaves the signal it starts on behind", async () => {
    const { ctx, tunes } = setup();
    radio.strength = (hz) => (hz <= 7_081_000 || hz === 7_086_000 ? -6 : -54);
    await runScan(ctx, ctx.scan!, 0);
    expect(tunes()[0]).toBe(7_081_000);
    expect(radio.hz).toBe(7_086_000);
  });

  it("does not move the dial while the radio is transmitting", async () => {
    const { ctx, ended, tunes } = setup();
    radio.ptt = "1";
    await runScan(ctx, ctx.scan!, 0);
    expect(tunes()).toEqual([]);
    expect(ended()).toEqual(["tx"]);
  });

  it("gives way when the dial is turned on the radio", async () => {
    const { ctx, ended, tunes } = setup();
    radio.onSet = () => { radio.onSet = () => {}; setTimeout(() => { radio.hz = 7_200_000; }, 0); };
    await runScan(ctx, ctx.scan!, 5);
    expect(tunes()).toHaveLength(1);
    expect(radio.hz).toBe(7_200_000);
    expect(ended()).toEqual(["dial"]);
  });

  it("reads the dial from the radio, not rigctld's cache, and puts the cache back", async () => {
    const { ctx } = setup({ to: 7_082_000 });
    const during: number[] = [];
    radio.onSet = () => { during.push(radio.cacheMs); if (during.length === 2) stopScan(ctx); };
    await runScan(ctx, ctx.scan!, 0);
    expect(during).toEqual([0, 0]);
    expect(radio.cacheMs).toBe(1000);
  });

  it("ends before a key-down is handled, and drops a step still queued", () => {
    const { ctx, ended } = setup();
    const reject = vi.fn();
    ctx.rigCommandQueue = [{ cmd: "F 7081000", useExtended: true, resolve: vi.fn(), reject, scan: true }];
    const client = createServerSocket();
    let scanningAtPtt: unknown = "unset";
    registerScanHandlers(client.socket, ctx);
    client.socket.on("set-ptt", () => { scanningAtPtt = ctx.scan; });
    client.receive("set-ptt", true);
    expect(scanningAtPtt).toBeNull();
    expect(ctx.rigCommandQueue).toEqual([]);
    expect(reject).toHaveBeenCalled();
    expect(ended()).toEqual(["tx"]);
  });

  it("refuses to start while transmitting", () => {
    const { ctx } = setup();
    ctx.scan = null;
    ctx.pttOwnerSocketId = "other";
    const client = createServerSocket();
    registerScanHandlers(client.socket, ctx);
    client.receive("scan:start", { from: 7_080_000, to: 7_090_000, step: 1000, direction: 1, threshold: -24 });
    expect(ctx.scan).toBeNull();
    expect(client.sent[0].event).toBe("rig-op-error");
  });

  it("rejects a request that makes no sense", () => {
    expect(parseScanRequest({ from: 7_090_000, to: 7_080_000, step: 1000, threshold: 0 })).toBeNull();
    expect(parseScanRequest({ from: 7_080_000, to: 7_090_000, step: 0, threshold: 0 })).toBeNull();
    expect(parseScanRequest(undefined)).toBeNull();
  });
});
