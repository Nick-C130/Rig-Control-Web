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
    io: { emit: vi.fn() },
    isConnected: true,
    audioStatus: "playing",
    audioOutputProcess: {},
    swrTrip: null,
    voiceJob: null,
    pttOwnerSocketId: null,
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

  it("refuses when tripped, in CW, without backend audio or already transmitting", async () => {
    for (const overrides of [
      { swrTrip: {} },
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
