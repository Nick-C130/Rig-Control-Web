// @vitest-environment node
import fs from "fs";
import os from "os";
import path from "path";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ServerContext } from "./context.ts";

const releasePtt = vi.fn(async (ctx: ServerContext, socketId: string) => {
  if (ctx.pttOwnerSocketId === socketId) { ctx.pttOwnerSocketId = null; ctx.lastStatus.ptt = false; }
});
vi.mock("./rigComm.ts", () => ({ releasePttForSocket: releasePtt }));

const { playClip, takeVoiceFrames, stopVoiceKeyer, toFrames, clipDir, FRAME_BYTES } = await import("./voiceKeyer.ts");

let dir: string;
let commands: string[];

function makeCtx(overrides: Partial<ServerContext> = {}): ServerContext {
  return {
    io: { emit: vi.fn(), to: vi.fn(() => ({ emit: vi.fn() })), sockets: { adapter: { rooms: new Map() } } },
    isConnected: true,
    audioStatus: "playing",
    audioOutputProcess: {},
    voiceJob: null,
    voiceRestore: null,
    rigctldSettings: { rigNumber: "1" },
    pttOwnerSocketId: null,
    pttChain: Promise.resolve(),
    outboundJitterBuffer: [],
    lastStatus: { mode: "USB", ptt: false, powerState: "on" },
    sendToRig: vi.fn(async (cmd: string) => { commands.push(cmd); return cmd === "t" ? "1" : ""; }),
    ...overrides,
  } as unknown as ServerContext;
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcw-voice-"));
  fs.writeFileSync(path.join(dir, "0.pcm"), Buffer.alloc(FRAME_BYTES * 5, 1));
  commands = [];
  releasePtt.mockClear();
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe("voice keyer", () => {
  it("keys, plays the clip paced to the clock, then unkeys", async () => {
    const ctx = makeCtx();
    expect(await playClip(ctx, "s1", dir, 0)).toBeNull();
    expect(commands).toEqual(["T 1", "t"]);
    const start = ctx.voiceJob!.startedAt!;
    const total = ctx.voiceJob!.frames.length;
    expect(takeVoiceFrames(ctx, start)).toHaveLength(3);
    // A late timer tick catches up instead of falling behind.
    expect(takeVoiceFrames(ctx, start + 100)).toHaveLength(5);
    expect(releasePtt).not.toHaveBeenCalled();
    takeVoiceFrames(ctx, start + total * 20);
    expect(ctx.voiceJob).toBeNull();
    await vi.waitFor(() => expect(releasePtt).toHaveBeenCalled());
  });

  it("sends the clip to the operator only when they are monitoring", async () => {
    for (const monitoring of [false, true]) {
      const emit = vi.fn();
      const to = vi.fn(() => ({ emit }));
      const rooms = new Map(monitoring ? [["clip-monitor", new Set(["s1"])]] : []);
      const ctx = makeCtx({ io: { emit: vi.fn(), to, sockets: { adapter: { rooms } } } } as unknown as Partial<ServerContext>);
      await playClip(ctx, "s1", dir, 0);
      if (monitoring) {
        expect(to).toHaveBeenCalledWith("s1");
        expect(emit).toHaveBeenCalledWith("voice-keyer:on-air", { slot: 0, pcm: Buffer.concat(toFrames(Buffer.alloc(FRAME_BYTES * 5, 1))) });
      } else {
        expect(emit).not.toHaveBeenCalled();
      }
      await stopVoiceKeyer(ctx);
    }
  });

  it("refuses in CW, without backend audio or already transmitting", async () => {
    for (const overrides of [
      { lastStatus: { mode: "CW", ptt: false } },
      { audioStatus: "stopped" },
      { lastStatus: { mode: "USB", ptt: true } },
      { isConnected: false },
    ]) {
      expect(await playClip(makeCtx(overrides as Partial<ServerContext>), "s1", dir, 0)).toEqual(expect.any(String));
    }
    expect(await playClip(makeCtx(), "s1", dir, 3)).toMatch(/Nothing recorded/);
    expect(commands).toEqual([]);
  });

  /** A G90 whose reported mode follows M commands. */
  function makeG90(mode: string): ServerContext {
    let current = mode;
    return makeCtx({
      rigctldSettings: { rigNumber: "3088" },
      lastStatus: { mode, ptt: false, powerState: "on" },
      sendToRig: vi.fn(async (cmd: string) => {
        commands.push(cmd);
        if (cmd.startsWith("M ")) current = cmd.split(" ")[1];
        return cmd === "t" ? "1" : cmd === "m" ? `${current}\n2400` : "";
      }),
    } as unknown as Partial<ServerContext>);
  }

  it("uses U-D/L-D on a G90 for the clip and restores the sideband afterwards", async () => {
    for (const [mode, data] of [["USB", "PKTUSB"], ["LSB", "PKTLSB"]]) {
      commands = [];
      const ctx = makeG90(mode);
      expect(await playClip(ctx, "s1", dir, 0)).toBeNull();
      expect(commands).toEqual([`M ${data} -1`, "m", "T 1", "t"]);
      await stopVoiceKeyer(ctx);
      await ctx.voiceRestore;
      expect(commands).toContain(`M ${mode} -1`);
      expect(commands.indexOf("T 0")).toBeLessThan(commands.indexOf(`M ${mode} -1`));
      expect(ctx.lastStatus.mode).toBe(mode);
    }
  });

  it("does not key a G90 stopped while still switching mode", async () => {
    const ctx = makeG90("USB");
    const send = ctx.sendToRig;
    ctx.sendToRig = vi.fn(async (cmd: string) => {
      const reply = await send(cmd, true, true);
      if (cmd === "M PKTUSB -1") void stopVoiceKeyer(ctx);
      return reply;
    }) as ServerContext["sendToRig"];
    await playClip(ctx, "s1", dir, 0);
    await ctx.voiceRestore;
    expect(commands).not.toContain("T 1");
    expect(ctx.lastStatus.mode).toBe("USB");
  });

  it("unkeys when stopped while still keying", async () => {
    const ctx = makeCtx();
    ctx.sendToRig = vi.fn(async (cmd: string) => {
      if (cmd === "T 1") await stopVoiceKeyer(ctx);
      return cmd === "t" ? "1" : "";
    });
    await playClip(ctx, "s1", dir, 0);
    expect(ctx.voiceJob).toBeNull();
    expect(releasePtt).toHaveBeenCalled();
  });

  it("pads the last frame and keeps callsigns inside the clip folder", () => {
    const frames = toFrames(Buffer.alloc(FRAME_BYTES + 10, 1));
    expect(frames.every(f => f.length === FRAME_BYTES)).toBe(true);
    expect(clipDir("/data", "../../etc")).toBe(path.join("/data", "voice-clips", "______ETC"));
  });
});
