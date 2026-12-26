// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import type { ServerContext } from "./context.ts";
import { registerRigCommHandlers } from "./rigComm.ts";

/** A G90 whose mode and PTT follow the commands sent to it. */
function setup(mode: string, micClient: string | null) {
  const commands: string[] = [];
  let current = mode;
  let ptt = "0";
  const handlers = new Map<string, (arg?: unknown) => unknown>();
  const socket = { id: "s1", clientId: "c1", emit: vi.fn(), on: (event: string, fn: (arg?: unknown) => unknown) => handlers.set(event, fn) };
  const ctx = {
    io: { emit: vi.fn() },
    isConnected: true,
    isRigBusy: false,
    audioStatus: "playing",
    activeMicClientId: micClient,
    micModeSwitch: null,
    voiceRestore: null,
    voiceJob: null,
    cwTextJob: null,
    swrTrip: null,
    pttOwnerSocketId: null,
    authenticatedSockets: new Map([["s1", {}]]),
    pttChain: Promise.resolve(),
    rigctldSettings: { rigNumber: "3088" },
    lastStatus: { mode, ptt: false },
  } as unknown as ServerContext;
  // sendToRig queues onto the context; answer each command as it arrives.
  const queue: { cmd: string; resolve: (v: string) => void }[] = [];
  ctx.rigCommandQueue = queue as unknown as ServerContext["rigCommandQueue"];
  const answer = (cmd: string) => {
    commands.push(cmd);
    if (cmd.startsWith("M ")) current = cmd.split(" ")[1];
    if (cmd.startsWith("T ")) ptt = cmd.split(" ")[1];
    return cmd === "t" ? ptt : cmd === "m" ? `${current}\n2400` : "";
  };
  queue.unshift = (...items) => { for (const item of items) item.resolve(answer(item.cmd)); return 0; };
  queue.push = queue.unshift;
  ctx.isRigBusy = true;
  ctx.sendToRig = (async (cmd: string) => answer(cmd)) as ServerContext["sendToRig"];
  registerRigCommHandlers(socket as never, ctx);
  return {
    ctx, commands,
    setPtt: (state: boolean) => handlers.get("set-ptt")!(state) as Promise<void>,
    setMode: (next: string) => handlers.get("set-mode")!({ mode: next, bandwidth: "-1" } as never) as Promise<void>,
  };
}

describe("browser mic on a G90", () => {
  it("uses U-D for the over and returns to USB, even on a quick press and release", async () => {
    const { ctx, commands, setPtt } = setup("USB", "c1");
    await Promise.all([setPtt(true), setPtt(false)]);
    expect(commands.filter(c => /^[TM] /.test(c))).toEqual(["M PKTUSB -1", "T 1", "T 0", "T 0", "M USB -1"]);
    expect(ctx.lastStatus.mode).toBe("USB");
    expect(ctx.micModeSwitch).toBeNull();
  });

  it("leaves the mode alone when the computer mic isn't this client's", async () => {
    for (const micClient of [null, "someone-else"]) {
      const { commands, setPtt } = setup("LSB", micClient);
      await setPtt(true);
      await setPtt(false);
      expect(commands.some(c => c.startsWith("M "))).toBe(false);
    }
  });
});

describe("choosing USB in the app on a G90", () => {
  it("holds the radio in U-D, still calls it USB, and keys without switching", async () => {
    const { ctx, commands, setMode, setPtt } = setup("USB", "c1");
    await setMode("USB");
    expect(commands).toContain("M PKTUSB 2700");
    expect(ctx.lastStatus.mode).toBe("USB");
    commands.length = 0;
    await setPtt(true);
    await setPtt(false);
    expect(commands.some(c => c.startsWith("M "))).toBe(false);
  });
});
