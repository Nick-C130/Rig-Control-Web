// Voice keyer: clips recorded in the browser, stored on the server and played into the radio
// through the backend audio output. The server keys and unkeys PTT itself, so a clip finishes
// (or is cut off) correctly even if the browser stalls.
//
// Clips are raw 48 kHz mono 16-bit PCM in <dataDir>/voice-clips/<CALLSIGN>/<slot>.pcm.

import fs from "fs";
import path from "path";
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { vlogAudio as vlog } from "./vlog.ts";
import { rearAudioSwitch, restoreMode, setRigMode } from "./rearAudio.ts";

export const VOICE_SLOTS = 8;
export const FRAME_BYTES = 960 * 2; // 20 ms
export const MAX_CLIP_BYTES = 30 * 48000 * 2;
export const MAX_CHUNK_BYTES = 512 * 1024;
/** Silence after the clip so the end isn't cut off by output buffering. */
const TAIL_FRAMES = 12;
/** Frames kept queued ahead of real time. */
const LEAD_FRAMES = 3;

const VOICE_RIG_MODES = new Set(["USB", "LSB", "PKTUSB", "PKTLSB", "AM", "AMN", "FM", "FMN", "FM-D", "PKTFM"]);

export const isValidSlot = (slot: unknown): slot is number =>
  Number.isInteger(slot) && (slot as number) >= 0 && (slot as number) < VOICE_SLOTS;

export function clipDir(dataDir: string, callsign: string): string {
  const safe = callsign.toUpperCase().replace(/[^A-Z0-9]/g, "_").slice(0, 32) || "_";
  return path.join(dataDir, "voice-clips", safe);
}

const clipPath = (dir: string, slot: number) => path.join(dir, `${slot}.pcm`);

export function listClips(dir: string): { slot: number; seconds: number }[] {
  const clips: { slot: number; seconds: number }[] = [];
  for (let slot = 0; slot < VOICE_SLOTS; slot++) {
    try {
      const { size } = fs.statSync(clipPath(dir, slot));
      clips.push({ slot, seconds: size / (48000 * 2) });
    } catch { /* empty slot */ }
  }
  return clips;
}

export function toFrames(pcm: Buffer): Buffer[] {
  const frames: Buffer[] = [];
  for (let offset = 0; offset < pcm.length; offset += FRAME_BYTES) {
    const frame = Buffer.alloc(FRAME_BYTES);
    pcm.copy(frame, 0, offset, offset + FRAME_BYTES);
    frames.push(frame);
  }
  for (let i = 0; i < TAIL_FRAMES; i++) frames.push(Buffer.alloc(FRAME_BYTES));
  return frames;
}

const broadcast = (ctx: ServerContext) =>
  ctx.io.emit("voice-keyer:state", { playing: ctx.voiceJob ? ctx.voiceJob.slot : null });

/**
 * Drops the clip, for callers that key or unkey the radio themselves. PTT is only touched when the
 * clip had switched mode, which then has to be undone.
 */
export function abortVoiceKeyer(ctx: ServerContext): void {
  const job = ctx.voiceJob;
  if (!job) return;
  ctx.voiceJob = null;
  broadcast(ctx);
  if (job.restore) void restoreMode(ctx, job.restore);
}

async function unkey(ctx: ServerContext, socketId: string): Promise<void> {
  // Loaded lazily: rigComm imports this module.
  const { releasePttForSocket } = await import("./rigComm.ts");
  await releasePttForSocket(ctx, socketId);
}

/** Stops the clip and unkeys the radio. */
export async function stopVoiceKeyer(ctx: ServerContext): Promise<void> {
  const job = ctx.voiceJob;
  if (!job) return;
  abortVoiceKeyer(ctx);
  await unkey(ctx, job.socketId);
}

/**
 * Called by the backend audio output timer. Returns the frames to write now (paced against the
 * clock, since a 20 ms timer can run slow, notably on Windows), or null when no clip is playing.
 */
export function takeVoiceFrames(ctx: ServerContext, now = Date.now()): Buffer[] | null {
  const job = ctx.voiceJob;
  if (!job || job.startedAt === null) return null;
  // Manual PTT, SWR trip and power-off abort explicitly. lastStatus.ptt is deliberately not
  // checked: a poll that read PTT just before the clip keyed can briefly report it off.
  if (!ctx.isConnected) {
    void stopVoiceKeyer(ctx);
    return null;
  }
  const due = Math.min(job.frames.length, Math.floor((now - job.startedAt) / 20) + LEAD_FRAMES);
  const frames = job.frames.slice(job.next, due);
  job.next = Math.max(job.next, due);
  // Unkey only once the last frame has had time to play out.
  if (job.next >= job.frames.length && now - job.startedAt >= job.frames.length * 20) void stopVoiceKeyer(ctx);
  return frames;
}

/** Why a clip can't be transmitted right now, or null when it can. */
export function voiceRefusal(ctx: ServerContext): string | null {
  if (ctx.swrTrip) return "TX blocked: SWR protection tripped. Clear the alert to transmit.";
  if (!ctx.isConnected || ctx.lastStatus.powerState === "off") return "Radio is not connected.";
  if (!VOICE_RIG_MODES.has(ctx.lastStatus.mode)) return "The voice keyer needs a voice mode (USB, LSB, AM or FM).";
  if (ctx.audioStatus !== "playing" || !ctx.audioOutputProcess) {
    return "Start backend audio (Audio Settings) with the radio's sound card as output first.";
  }
  if (ctx.voiceJob) return "A voice clip is already playing.";
  if (ctx.lastStatus.ptt) return "The radio is already transmitting.";
  return null;
}

export async function playClip(ctx: ServerContext, socketId: string, dir: string, slot: number): Promise<string | null> {
  if (ctx.voiceRestore) await ctx.voiceRestore;
  const refusal = voiceRefusal(ctx);
  if (refusal) return refusal;
  let pcm: Buffer;
  try { pcm = fs.readFileSync(clipPath(dir, slot)); } catch { return "Nothing recorded in that slot."; }

  const job = {
    socketId, slot, frames: toFrames(pcm), next: 0, startedAt: null as number | null,
    restore: rearAudioSwitch(ctx),
  };
  ctx.voiceJob = job;
  // Claim PTT before the rig round trip so a disconnect mid-command still unkeys.
  ctx.pttOwnerSocketId = socketId;
  broadcast(ctx);
  try {
    if (job.restore) {
      const switched = await setRigMode(ctx, job.restore.to);
      if (ctx.voiceJob !== job) {
        // Stopped while switching; restore again in case that ran before the switch did.
        await restoreMode(ctx, job.restore);
        await unkey(ctx, socketId);
        return null;
      }
      if (switched !== job.restore.to) {
        abortVoiceKeyer(ctx);
        await unkey(ctx, socketId);
        return "Could not switch the radio to data mode (U-D/L-D) for the clip.";
      }
    }
    await ctx.sendToRig("T 1", true, true);
    const keyed = (await ctx.sendToRig("t", true, true)) === "1";
    if (ctx.voiceJob !== job) {
      // Stopped while keying. Unless a manual PTT took over, make sure the radio is released.
      await unkey(ctx, socketId);
      return null;
    }
    if (!keyed) {
      abortVoiceKeyer(ctx);
      await unkey(ctx, socketId);
      return "The radio did not key.";
    }
    ctx.lastStatus = { ...ctx.lastStatus, ptt: true };
    ctx.outboundJitterBuffer = [];
    job.startedAt = Date.now();
    ctx.io.emit("rig-status", ctx.lastStatus);
    return null;
  } catch (err) {
    vlog(`[VOICE] Failed to key: ${err}`);
    abortVoiceKeyer(ctx);
    await unkey(ctx, socketId);
    return "Failed to key the radio.";
  }
}

export function registerVoiceKeyerHandlers(socket: Socket, ctx: ServerContext): void {
  const dir = () => clipDir(ctx.dataDir, ctx.authenticatedSockets.get(socket.id)?.callsign ?? "");
  let upload: { slot: number; chunks: Buffer[]; size: number } | null = null;

  const sendList = () => socket.emit("voice-keyer:clips", listClips(dir()));

  socket.on("voice-keyer:list", () => {
    sendList();
    socket.emit("voice-keyer:state", { playing: ctx.voiceJob ? ctx.voiceJob.slot : null });
  });

  // A clip arrives in chunks (the socket's message limit is 1 MB); `last` commits it.
  socket.on("voice-keyer:upload", (msg: { slot?: unknown; first?: boolean; last?: boolean; data?: unknown } = {}, ack?: (r: { ok: boolean; error?: string }) => void) => {
    const fail = (error: string) => { upload = null; ack?.({ ok: false, error }); };
    const { slot, data } = msg;
    if (!isValidSlot(slot) || !Buffer.isBuffer(data) || data.length > MAX_CHUNK_BYTES) return fail("Invalid recording.");
    if (msg.first) upload = { slot, chunks: [], size: 0 };
    if (!upload || upload.slot !== slot) return fail("Upload interrupted.");
    upload.chunks.push(data);
    upload.size += data.length;
    if (upload.size > MAX_CLIP_BYTES) return fail("Recording is longer than 30 seconds.");
    if (msg.last) {
      try {
        fs.mkdirSync(dir(), { recursive: true });
        fs.writeFileSync(clipPath(dir(), slot), Buffer.concat(upload.chunks));
      } catch (err) {
        console.error("[VOICE] Failed to save clip:", err);
        return fail("Could not save the recording.");
      }
      upload = null;
      sendList();
    }
    ack?.({ ok: true });
  });

  socket.on("voice-keyer:get", ({ slot }: { slot?: unknown } = {}, ack?: (pcm: Buffer | null) => void) => {
    if (!isValidSlot(slot)) return ack?.(null);
    try { ack?.(fs.readFileSync(clipPath(dir(), slot))); } catch { ack?.(null); }
  });

  socket.on("voice-keyer:delete", ({ slot }: { slot?: unknown } = {}) => {
    if (!isValidSlot(slot)) return;
    try { fs.rmSync(clipPath(dir(), slot), { force: true }); } catch (err) { console.error("[VOICE] Failed to delete clip:", err); }
    sendList();
  });

  socket.on("voice-keyer:play", async ({ slot }: { slot?: unknown } = {}) => {
    if (!isValidSlot(slot)) return;
    const refusal = await playClip(ctx, socket.id, dir(), slot);
    if (refusal) socket.emit("rig-op-error", refusal);
  });

  socket.on("voice-keyer:stop", () => { void stopVoiceKeyer(ctx); });
}
