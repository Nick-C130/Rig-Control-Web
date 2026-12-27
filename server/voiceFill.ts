// "Say the callsign": a speech model on this computer turns a short recording from the operator's
// mic into a suggested callsign and signal report. It only suggests; nothing here logs a contact
// or touches the radio. Nothing runs until the button is used, and the model process exits again
// after a few idle minutes.

import { fork, spawn, type ChildProcess } from "child_process";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { Readable } from "stream";
import { pipeline } from "stream/promises";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { parseHeard } from "./callsignParse.ts";

export const SAMPLE_RATE = 16000;
export const MAX_SECONDS = 12;
export const IDLE_MS = 5 * 60_000;

// NVIDIA Parakeet TDT 0.6b v2 (CC-BY-4.0), packaged for sherpa-onnx.
export const MODEL = {
  name: "sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8",
  url: "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v2-int8.tar.bz2",
  sha256: "32138e576b4f074155bb3c51f3a7c242c741948b5fce2c6e670cfbf43ccd4775",
  bytes: 482423982,
  files: ["encoder.int8.onnx", "encoder.int8.weights", "decoder.int8.onnx", "joiner.int8.onnx", "tokens.txt", "bpe.vocab"],
};

export interface VoiceFillStatus {
  ok: true;
  ready: boolean;
  downloading: boolean;
  /** 0 to 100 while downloading. */
  percent: number;
  error: string;
  megabytes: number;
  canDownload: boolean;
}

export interface VoiceFillDeps {
  startWorker?: (modelDir: string) => ChildProcess;
  download?: (modelRoot: string, onPercent: (percent: number) => void) => Promise<void>;
}

/** Downloads, verifies and unpacks the model into <modelRoot>/<MODEL.name>. */
async function downloadModel(modelRoot: string, onPercent: (percent: number) => void): Promise<void> {
  const staging = path.join(modelRoot, "partial");
  fs.rmSync(staging, { recursive: true, force: true });
  fs.mkdirSync(staging, { recursive: true });
  try {
    const response = await fetch(MODEL.url);
    if (!response.ok || !response.body) throw new Error(`Download failed (HTTP ${response.status})`);
    const hash = crypto.createHash("sha256");
    let done = 0;
    await pipeline(
      Readable.fromWeb(response.body as any),
      async function* (source) {
        for await (const chunk of source) {
          hash.update(chunk);
          done += chunk.length;
          onPercent(Math.min(99, Math.floor((done / MODEL.bytes) * 100)));
          yield chunk;
        }
      },
      fs.createWriteStream(path.join(staging, "model.tar.bz2")),
    );
    if (hash.digest("hex") !== MODEL.sha256) throw new Error("The downloaded file is damaged; try again");
    // Windows ships a tar that reads bzip2; name it outright so a Git tar on the PATH isn't used.
    const tar = process.platform === "win32" ? path.join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe") : "tar";
    await new Promise<void>((resolve, reject) => {
      const child = spawn(tar, ["-xjf", "model.tar.bz2"], { cwd: staging, stdio: "ignore", windowsHide: true });
      child.on("error", reject);
      child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("Could not unpack the model"))));
    });
    fs.rmSync(path.join(modelRoot, MODEL.name), { recursive: true, force: true });
    fs.renameSync(path.join(staging, MODEL.name), path.join(modelRoot, MODEL.name));
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

export function createVoiceFill(ctx: Pick<ServerContext, "baseDir" | "authenticatedSockets">, dataDir: string, deps: VoiceFillDeps = {}) {
  const modelRoot = path.join(dataDir, "voice-model");
  const modelDir = path.join(modelRoot, MODEL.name);
  const startWorker = deps.startWorker ?? ((dir: string) =>
    fork(path.join(ctx.baseDir, "server", "voiceWorker.cjs"), [dir], { serialization: "advanced" }));
  const download = deps.download ?? downloadModel;

  let downloading = false;
  let percent = 0;
  let downloadError = "";
  let worker: ChildProcess | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let nextId = 0;
  const waiting = new Map<number, { resolve: (text: string) => void; reject: (e: Error) => void }>();

  const ready = () => MODEL.files.every((f) => fs.existsSync(path.join(modelDir, f)));

  const stop = () => {
    if (idle) clearTimeout(idle);
    idle = null;
    worker?.kill();
    worker = null;
  };

  const fail = (child: ChildProcess, message: string) => {
    if (worker !== child) return;
    worker = null;
    for (const request of waiting.values()) request.reject(new Error(message));
    waiting.clear();
  };

  /** Sends audio (or nothing, just to load the model) to the worker. */
  const ask = (pcm: Int16Array | null): Promise<string> => {
    if (!worker) {
      const child = startWorker(modelDir);
      child.on("message", (m: { id: number; text?: string; error?: string }) => {
        const request = waiting.get(m.id);
        waiting.delete(m.id);
        if (m.error) request?.reject(new Error(m.error));
        else request?.resolve(m.text ?? "");
      });
      child.on("error", (e) => fail(child, e.message));
      child.on("exit", () => fail(child, "The speech model stopped (the computer may be short of memory)"));
      worker = child;
    }
    if (idle) clearTimeout(idle);
    idle = setTimeout(stop, IDLE_MS);
    idle.unref?.();
    const id = ++nextId;
    return new Promise((resolve, reject) => {
      waiting.set(id, { resolve, reject });
      worker!.send({ id, pcm });
    });
  };

  const transcribe = async (data: unknown) => {
    if (!ready()) return { ok: false, error: "The speech model isn't downloaded yet" };
    if (!Buffer.isBuffer(data) || data.length < 2 || data.length % 2) return { ok: false, error: "No audio received" };
    if (data.length > MAX_SECONDS * SAMPLE_RATE * 2) return { ok: false, error: "That recording is too long" };
    const pcm = new Int16Array(data.length / 2);
    for (let i = 0; i < pcm.length; i++) pcm[i] = data.readInt16LE(i * 2);
    const heard = (await ask(pcm)).trim();
    return { ok: true, heard, ...parseHeard(heard) };
  };

  const startDownload = () => {
    if (downloading || ready()) return;
    downloading = true;
    percent = 0;
    downloadError = "";
    download(modelRoot, (p) => { percent = p; })
      .catch((e) => { downloadError = e?.message ?? String(e); })
      .finally(() => { downloading = false; });
  };

  const register = (socket: Socket) => {
    // Handlers outlive a logout on the same socket, so every event re-checks the session.
    const on = (event: string, handler: (data: unknown, admin: boolean) => unknown) => {
      socket.on(event, async (data: unknown, ack?: (reply: unknown) => void) => {
        const reply = typeof data === "function" ? (data as (r: unknown) => void) : ack;
        const session = ctx.authenticatedSockets.get(socket.id);
        let result: unknown;
        try {
          result = session ? await handler(data, session.role === "admin") : { ok: false, error: "Not signed in" };
        } catch (e: any) {
          result = { ok: false, error: e?.message ?? String(e) };
        }
        if (typeof reply === "function") reply(result);
      });
    };
    const status = (admin: boolean): VoiceFillStatus => ({
      ok: true, ready: ready(), downloading, percent, error: downloadError,
      megabytes: Math.round(MODEL.bytes / 1e6), canDownload: admin,
    });
    on("voice-fill:status", (_data, admin) => status(admin));
    on("voice-fill:download", (_data, admin) => {
      if (!admin) return { ok: false, error: "Only an admin can download the speech model" };
      startDownload();
      return status(admin);
    });
    // Sent as recording starts, so the model is loading while the operator is still talking.
    on("voice-fill:prepare", async () => {
      if (ready()) await ask(null);
      return { ok: true };
    });
    on("voice-fill:transcribe", transcribe);
  };

  return { register, stop };
}
