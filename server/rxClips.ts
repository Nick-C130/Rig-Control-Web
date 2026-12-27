// Auto-recorded receive clips. The browser streams each clip here while it records, so a closed
// tab or a crash keeps what was already sent. Files are WAV (48 kHz mono 16-bit) in
// <dataDir>/recordings/, the header is rewritten after every chunk so the file always plays, and
// nothing here ever deletes a clip that holds audio.

import fs from "fs";
import path from "path";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { vlogAudio as vlog } from "./vlog.ts";

const SAMPLE_RATE = 48000;
const HEADER_BYTES = 44;
export const MAX_CHUNK_BYTES = 768 * 1024;
export const MAX_CLIP_BYTES = 31 * 60 * SAMPLE_RATE * 2;
/** New clips are refused past this, so a level set too low cannot fill the disk. */
export const MAX_FOLDER_BYTES = 2 * 1024 ** 3;
const NAME = /^rx-\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}Z(-\d+)?\.wav$/;

export interface RxClipInfo { name: string; bytes: number }
export interface RxClipList { dir: string; clips: RxClipInfo[] }

function wavHeader(dataBytes: number): Buffer {
  const h = Buffer.alloc(HEADER_BYTES);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + dataBytes, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20); // PCM
  h.writeUInt16LE(1, 22); // mono
  h.writeUInt32LE(SAMPLE_RATE, 24);
  h.writeUInt32LE(SAMPLE_RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(dataBytes, 40);
  return h;
}

export function listRxClips(dir: string): RxClipInfo[] {
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const clips: RxClipInfo[] = [];
  for (const name of names.filter(n => NAME.test(n)).sort().reverse()) {
    try { clips.push({ name, bytes: fs.statSync(path.join(dir, name)).size }); } catch { /* gone */ }
  }
  return clips;
}

/** Creates a new file without ever overwriting one. */
function createClip(dir: string, when: Date): { name: string; fd: number } {
  const stamp = when.toISOString().slice(0, 19).replace("T", "_").replace(/:/g, "-");
  for (let n = 1; ; n++) {
    const name = `rx-${stamp}Z${n > 1 ? `-${n}` : ""}.wav`;
    try {
      return { name, fd: fs.openSync(path.join(dir, name), "wx") };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
    }
  }
}

export function registerRxClipHandlers(socket: Socket, ctx: ServerContext, dataDir: string): void {
  const dir = path.join(dataDir, "recordings");
  // Handlers outlive a logout on the same socket.
  const signedIn = () => ctx.authenticatedSockets.has(socket.id);
  const open = new Map<string, { name: string; fd: number; bytes: number; failed: boolean }>();
  const reply = (ack: unknown, value: unknown) => { if (typeof ack === "function") ack(value); };

  const close = (id: string) => {
    const clip = open.get(id);
    if (!clip) return undefined;
    open.delete(id);
    try {
      fs.closeSync(clip.fd);
      if (clip.bytes === 0) fs.unlinkSync(path.join(dir, clip.name));
    } catch (e) {
      console.warn(`[RX-CLIP] Could not close ${clip.name}: ${(e as Error).message}`);
      clip.failed = true;
    }
    return clip;
  };

  socket.on("rx-clip:start", (id: unknown, ack?: unknown) => {
    if (!signedIn() || typeof id !== "string" || !id || open.has(id) || open.size >= 2) return reply(ack, { error: "Bad request." });
    try {
      fs.mkdirSync(dir, { recursive: true });
      const used = listRxClips(dir).reduce((n, c) => n + c.bytes, 0);
      if (used >= MAX_FOLDER_BYTES) return reply(ack, { error: `The recordings folder is full (${dir}). Move or delete some files.` });
      const clip = createClip(dir, new Date());
      fs.writeSync(clip.fd, wavHeader(0), 0, HEADER_BYTES, 0);
      open.set(id, { ...clip, bytes: 0, failed: false });
      vlog(`[RX-CLIP] Recording ${clip.name}`);
      reply(ack, { name: clip.name });
    } catch (e) {
      reply(ack, { error: `Could not write to ${dir}: ${(e as Error).message}` });
    }
  });

  socket.on("rx-clip:data", (id: unknown, data: unknown) => {
    const clip = typeof id === "string" ? open.get(id) : undefined;
    if (!clip || !Buffer.isBuffer(data)) return;
    if (data.length % 2 || data.length > MAX_CHUNK_BYTES || clip.bytes + data.length > MAX_CLIP_BYTES) {
      clip.failed = true;
      return;
    }
    try {
      fs.writeSync(clip.fd, data, 0, data.length, HEADER_BYTES + clip.bytes);
      clip.bytes += data.length;
      fs.writeSync(clip.fd, wavHeader(clip.bytes), 0, HEADER_BYTES, 0);
    } catch (e) {
      console.warn(`[RX-CLIP] Write failed for ${clip.name}: ${(e as Error).message}`);
      clip.failed = true;
    }
  });

  // `bytes` is what the browser sent, so it learns if anything went missing on the way.
  socket.on("rx-clip:end", (id: unknown, bytes: unknown, ack?: unknown) => {
    const clip = typeof id === "string" ? close(id) : undefined;
    reply(ack, clip && !clip.failed && clip.bytes === bytes ? { name: clip.name, dir } : { error: "The clip was not saved completely." });
  });

  socket.on("rx-clip:list", (ack?: unknown) => {
    if (signedIn()) reply(ack, { dir, clips: listRxClips(dir).slice(0, 10) });
  });

  socket.on("rx-clip:get", (name: unknown, ack?: unknown) => {
    if (!signedIn() || typeof name !== "string" || !NAME.test(name)) return reply(ack, { error: "No such clip." });
    fs.readFile(path.join(dir, name), (err, data) => reply(ack, err ? { error: "No such clip." } : { data }));
  });

  socket.on("disconnect", () => { for (const id of [...open.keys()]) close(id); });
}
