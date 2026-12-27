import { EventEmitter } from "events";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createVoiceFill, IDLE_MS, MAX_SECONDS, MODEL, SAMPLE_RATE } from "./voiceFill";

class FakeWorker extends EventEmitter {
  sent: any[] = [];
  kill = vi.fn();
  text: string;
  constructor(text: string) {
    super();
    this.text = text;
  }
  send(message: any) {
    this.sent.push(message);
    queueMicrotask(() => this.emit("message", { id: message.id, text: this.text }));
  }
}

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), "voice-")); });
afterEach(() => { vi.useRealTimers(); fs.rmSync(dir, { recursive: true, force: true }); });

function installModel(root = path.join(dir, "voice-model")) {
  fs.mkdirSync(path.join(root, MODEL.name), { recursive: true });
  for (const f of MODEL.files) fs.writeFileSync(path.join(root, MODEL.name, f), "x");
}

function setup(role: "admin" | "operator" | null = "admin", deps = {}) {
  const workers: FakeWorker[] = [];
  const voice = createVoiceFill(
    { baseDir: dir, authenticatedSockets: new Map(role ? [["s", { role } as any]] : []) },
    dir,
    { startWorker: () => { const w = new FakeWorker("Victor Kilo 3 Alpha Bravo, you are five seven."); workers.push(w); return w as any; }, ...deps },
  );
  const handlers: Record<string, (d: unknown, ack: (r: any) => void) => void> = {};
  voice.register({ id: "s", on: (e: string, h: any) => { handlers[e] = h; } } as any);
  const call = (event: string, data?: unknown) => new Promise<any>((resolve) => handlers[event](data, resolve));
  return { voice, workers, call };
}

const audio = Buffer.from(new Int16Array([0, 1000, -1000]).buffer);

describe("voice fill", () => {
  it("suggests the callsign and report it heard", async () => {
    installModel();
    const { call, workers } = setup();
    expect(await call("voice-fill:transcribe", audio)).toMatchObject({ ok: true, call: "VK3AB", rst: "57" });
    expect([...workers[0].sent[0].pcm]).toEqual([0, 1000, -1000]);
  });

  it("starts no model until asked, and lets it go when idle", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    installModel();
    const { call, workers } = setup();
    expect(workers).toHaveLength(0);
    await call("voice-fill:prepare");
    await call("voice-fill:transcribe", audio);
    expect(workers).toHaveLength(1);
    vi.advanceTimersByTime(IDLE_MS);
    expect(workers[0].kill).toHaveBeenCalled();
  });

  it("reports a model process that dies", async () => {
    installModel();
    const worker = Object.assign(new EventEmitter(), { send: () => queueMicrotask(() => worker.emit("exit")), kill: vi.fn() });
    const { call } = setup("admin", { startWorker: () => worker });
    expect(await call("voice-fill:transcribe", audio)).toMatchObject({ ok: false, error: expect.stringContaining("stopped") });
  });

  it("refuses bad audio, a missing model and signed-out clients", async () => {
    expect(await setup().call("voice-fill:transcribe", audio)).toMatchObject({ ok: false });
    installModel();
    const { call, workers } = setup();
    expect(await call("voice-fill:transcribe", "hello")).toMatchObject({ ok: false });
    expect(await call("voice-fill:transcribe", Buffer.alloc((MAX_SECONDS * SAMPLE_RATE + 1) * 2))).toMatchObject({ ok: false });
    expect(await setup(null).call("voice-fill:transcribe", audio)).toEqual({ ok: false, error: "Not signed in" });
    expect(workers).toHaveLength(0);
  });

  it("lets only an admin download the model", async () => {
    const download = vi.fn(async (root: string) => installModel(root));
    expect(await setup("operator", { download }).call("voice-fill:download")).toMatchObject({ ok: false });
    expect(download).not.toHaveBeenCalled();
    const { call } = setup("admin", { download });
    await call("voice-fill:download");
    expect(await call("voice-fill:status")).toMatchObject({ ready: true, downloading: false, error: "" });
  });

  it("keeps the reason a download failed", async () => {
    const { call } = setup("admin", { download: async () => { throw new Error("no internet"); } });
    await call("voice-fill:download");
    await Promise.resolve();
    expect(await call("voice-fill:status")).toMatchObject({ ready: false, error: "no internet" });
  });
});
