// @vitest-environment node
// Nothing may leave the radio transmitting: real command queue, real voice keyer, simulated radio.
import { EventEmitter } from "events";
import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInitialContext, type ServerContext } from "./context.ts";
import { connectToRig, registerRigCommHandlers, sendToRig, stopPolling } from "./rigComm.ts";
import { FRAME_BYTES, playClip, stopVoiceKeyer, takeVoiceFrames } from "./voiceKeyer.ts";
import { registerCwHandlers, sendCwText, stopCwText } from "./cw.ts";

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "rcw-ptt-"));
  fs.writeFileSync(path.join(dir, "0.pcm"), Buffer.alloc(FRAME_BYTES * 2, 1));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

/** A radio that takes `delay` ms per command and whose PTT and mode follow what it is sent. */
function setup({ delay = 5, rigNumber = "1", failReleases = 0 } = {}) {
  const radio = { ptt: "0", mode: "USB", sent: [] as string[], failReleases };
  const reply = (cmd: string) => {
    radio.sent.push(cmd);
    if (cmd === "T 0" && radio.failReleases-- > 0) return "x:\nRPRT -5\n";
    if (/^T [01]$/.test(cmd)) radio.ptt = cmd[2];
    if (cmd.startsWith("M ")) radio.mode = cmd.split(" ")[1];
    const value = cmd === "t" ? radio.ptt : cmd === "m" ? `${radio.mode}\n2400` : "";
    return `x:\n${value ? `${value}\n` : ""}RPRT 0\n`;
  };
  const rigSocket = Object.assign(new EventEmitter(), {
    destroyed: false,
    destroy() { this.destroyed = true; },
    write(line: string) {
      const answer = reply(line.trim().replace(/^\+\\?/, ""));
      setTimeout(() => rigSocket.emit("data", Buffer.from(answer)), delay);
    },
  });
  const emit = vi.fn();
  const ctx = createInitialContext({ emit, to: () => ({ emit }), sockets: { adapter: { rooms: new Map() } } } as never, "/base", dir);
  ctx.rigSocket = rigSocket as never;
  ctx.isConnected = true;
  ctx.audioStatus = "playing";
  ctx.audioOutputProcess = {} as never;
  ctx.rigctldSettings.rigNumber = rigNumber;
  ctx.sendToRig = (cmd, ext, pri, cw) => sendToRig(ctx, cmd, ext, pri, undefined, cw);
  ctx.authenticatedSockets.set("s1", {} as never);

  const handlers = new Map<string, (arg?: unknown) => unknown>();
  const socket = { id: "s1", clientId: "c1", emit: vi.fn(), on: (e: string, fn: (arg?: unknown) => unknown) => handlers.set(e, fn) };
  registerRigCommHandlers(socket as never, ctx);
  registerCwHandlers(socket as never, ctx);
  return { ctx, radio, emit, send: (event: string, arg?: unknown) => handlers.get(event)!(arg) };
}

/** Runs the audio timer's side of the clip until it ends. */
async function playOut(ctx: ServerContext) {
  while (ctx.voiceJob) { takeVoiceFrames(ctx); await wait(10); }
}

describe("the radio is never left keyed", () => {
  it("when a clip is stopped while its key-down is still queued behind a poll", async () => {
    const { ctx, radio } = setup({ delay: 30 });
    void sendToRig(ctx, "l STRENGTH", true);
    const playing = playClip(ctx, "s1", dir, 0);
    await wait(5);
    await stopVoiceKeyer(ctx);
    expect(await playing).toBeNull();
    await wait(100);
    expect(radio.ptt).toBe("0");
  });

  it("when a clip is stopped and another started straight away", async () => {
    for (const stopAfter of [2, 12, 25]) {
      const { ctx, radio } = setup({ delay: 10 });
      void playClip(ctx, "s1", dir, 0);
      await wait(stopAfter);
      void stopVoiceKeyer(ctx);
      await playClip(ctx, "s1", dir, 0);
      await playOut(ctx);
      await wait(100);
      expect(radio.ptt).toBe("0");
    }
  });

  it("when a manual press and release interrupts a clip that is still keying", async () => {
    const { ctx, radio, send } = setup({ delay: 20 });
    void sendToRig(ctx, "l STRENGTH", true);
    void playClip(ctx, "s1", dir, 0);
    await wait(2);
    await Promise.all([send("set-ptt", true), send("set-ptt", false)]);
    await wait(150);
    expect(ctx.voiceJob).toBeNull();
    expect(radio.ptt).toBe("0");
  });

  it("when the audio output dies and never asks for the rest of the clip", async () => {
    const { ctx, radio } = setup();
    await playClip(ctx, "s1", dir, 0);
    expect(radio.ptt).toBe("1");
    await vi.waitFor(() => expect(radio.ptt).toBe("0"), { timeout: 3000 });
  });

  it("when the first releases are rejected", async () => {
    const { ctx, radio } = setup({ failReleases: 2 });
    await playClip(ctx, "s1", dir, 0);
    await stopVoiceKeyer(ctx);
    expect(radio.ptt).toBe("0");
  });

  it("without saying so, if it refuses every release", async () => {
    const { ctx, emit } = setup({ failReleases: 99 });
    await playClip(ctx, "s1", dir, 0);
    await stopVoiceKeyer(ctx);
    expect(emit).toHaveBeenCalledWith("rig-op-error", expect.stringMatching(/did not confirm/));
  });

  it("when the user disconnects the rig mid-clip", async () => {
    const { ctx, radio, send } = setup();
    await playClip(ctx, "s1", dir, 0);
    await send("disconnect-rig");
    expect(radio.ptt).toBe("0");
    expect(ctx.isConnected).toBe(false);
  });

  it("when the keying method changes in the middle of a CW macro", async () => {
    const { ctx, radio, send } = setup();
    ctx.lastStatus.mode = "CW";
    ctx.cwSettings = { ...ctx.cwSettings, enabled: true, keyingMethod: "rigctld-ptt", wpm: 5 };
    expect(sendCwText(ctx, "s1", "TTT")).toBeNull();
    await wait(60);
    expect(radio.ptt).toBe("1");
    await send("update-cw-settings", { keyingMethod: "dtr", keyerPort: "" });
    await wait(50);
    stopCwText(ctx);
    expect(radio.ptt).toBe("0");
  });

  it("because a command cut off by a closed link holds up the release", async () => {
    const { ctx, radio } = setup({ delay: 10_000 });
    const old = ctx.rigSocket!;
    const poll = sendToRig(ctx, "l STRENGTH", true);
    ctx.rigSocket = setup().ctx.rigSocket;
    old.emit("close", false);
    await expect(poll).rejects.toMatch(/closed/);
    await sendToRig(ctx, "T 0", true, true);
    expect(old.destroyed).toBe(false);
    expect(radio.sent).toEqual(["l STRENGTH"]);
  });

  it("when the link drops mid-clip: the release is sent first thing on reconnect", async () => {
    const received: string[] = [];
    const server = net.createServer((s) => s.on("data", (d) => {
      const cmd = d.toString().trim().replace(/^\+\\?/, "");
      received.push(cmd);
      s.write(`x:\n${cmd === "t" ? "0\n" : ""}RPRT 0\n`);
    }));
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { ctx } = setup();
    try {
      await playClip(ctx, "s1", dir, 0);
      ctx.isConnected = false;
      ctx.rigSocket!.destroy();
      takeVoiceFrames(ctx);
      await vi.waitFor(() => expect(ctx.pttReleaseOwed).toBe(true));
      connectToRig(ctx, "127.0.0.1", (server.address() as net.AddressInfo).port);
      await vi.waitFor(() => expect(received[0]).toBe("T 0"));
      await vi.waitFor(() => expect(ctx.pttReleaseOwed).toBe(false));
    } finally {
      ctx.autoReconnect = false;
      stopPolling(ctx);
      ctx.rigSocket?.destroy();
      server.close();
    }
  });
});

describe("the radio is never keyed late", () => {
  it("for a client that disconnected while its press waited its turn", async () => {
    const { ctx, radio, send } = setup({ delay: 20 });
    ctx.voiceRestore = wait(40).then(() => { ctx.voiceRestore = null; });
    const press = send("set-ptt", true);
    await wait(5);
    ctx.authenticatedSockets.delete("s1");
    await press;
    expect(radio.sent).not.toContain("T 1");
  });

  it("for a clip stopped while the last one is still restoring the mode", async () => {
    const { ctx, radio } = setup({ delay: 10, rigNumber: "3088" });
    await playClip(ctx, "s1", dir, 0);
    void stopVoiceKeyer(ctx);
    radio.sent.length = 0;
    const second = playClip(ctx, "s1", dir, 0);
    await stopVoiceKeyer(ctx);
    await second;
    await wait(100);
    expect(radio.sent).not.toContain("T 1");
    expect(radio.mode).toBe("USB");
  });
});
