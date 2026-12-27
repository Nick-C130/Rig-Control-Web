import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, cleanup, act } from "@testing-library/react";
import { useTxMonitor } from "./useTxMonitor";

const node = () => ({ gain: { value: 0 }, connect: vi.fn(), disconnect: vi.fn() });
let contexts: FakeContext[] = [];

class FakeContext {
  destination = {};
  state = "suspended";
  gains: ReturnType<typeof node>[] = [];
  clips: any[] = [];
  options: AudioContextOptions;
  constructor(options: AudioContextOptions) { this.options = options; contexts.push(this); }
  resume = vi.fn(async () => { this.state = "running"; });
  suspend = vi.fn(async () => { this.state = "suspended"; });
  close = vi.fn(async () => { this.state = "closed"; });
  createMediaStreamSource = () => node();
  createGain = () => { const g = node(); this.gains.push(g); return g; };
  createBuffer = (_c: number, length: number) => { const data = new Float32Array(length); return { getChannelData: () => data }; };
  createBufferSource = () => { const s = { ...node(), buffer: null, onended: null, start: vi.fn(), stop: vi.fn() }; this.clips.push(s); return s; };
}

function fakeSocket() {
  const handlers = new Map<string, Set<(...a: any[]) => void>>();
  return {
    emit: vi.fn(),
    on: (e: string, f: (...a: any[]) => void) => { (handlers.get(e) ?? handlers.set(e, new Set()).get(e)!).add(f); },
    off: (e: string, f: (...a: any[]) => void) => { handlers.get(e)?.delete(f); },
    fire: (e: string, ...a: any[]) => act(() => { handlers.get(e)?.forEach(f => f(...a)); }),
  };
}

beforeEach(() => { contexts = []; vi.stubGlobal("AudioContext", FakeContext); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup() {
  const socket = fakeSocket();
  const micStream = {} as MediaStream;
  const hook = renderHook(() => useTxMonitor({ socket: socket as any, micStream, micMuted: false, outputDevice: "default" }));
  return { socket, hook };
}

describe("useTxMonitor", () => {
  it("plays the mic through a low latency context that only runs while keyed", () => {
    const { socket, hook } = setup();
    expect(contexts).toHaveLength(0);
    act(() => hook.result.current.setTxMonitor(true));
    const [ctx] = contexts;
    expect(ctx.options.latencyHint).toBe("interactive");
    expect(ctx.state).toBe("suspended");
    socket.fire("rig-status", { ptt: true });
    expect(ctx.state).toBe("running");
    expect(ctx.gains[0].gain.value).toBe(0.5);
    socket.fire("rig-status", { ptt: false });
    expect(ctx.state).toBe("suspended");
    act(() => hook.result.current.setTxMonitor(false));
    expect(ctx.close).toHaveBeenCalled();
    expect(socket.emit).toHaveBeenLastCalledWith("voice-keyer:monitor", false);
  });

  it("plays a voice clip instead of the mic, and stops with it", () => {
    const { socket, hook } = setup();
    act(() => hook.result.current.setTxMonitor(true));
    expect(socket.emit).toHaveBeenLastCalledWith("voice-keyer:monitor", true);
    const [ctx] = contexts;
    socket.fire("voice-keyer:state", { playing: 0 });
    socket.fire("rig-status", { ptt: true });
    socket.fire("voice-keyer:on-air", { slot: 0, pcm: new Int16Array([0, 1000]).buffer });
    expect(ctx.clips[0].start).toHaveBeenCalled();
    expect(ctx.gains[0].gain.value).toBe(0);
    expect(ctx.state).toBe("running");
    socket.fire("voice-keyer:state", { playing: null });
    socket.fire("rig-status", { ptt: false });
    expect(ctx.clips[0].stop).toHaveBeenCalled();
    expect(ctx.state).toBe("suspended");
  });
});
