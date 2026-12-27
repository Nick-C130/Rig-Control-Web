// Band scan: steps the receive frequency up and down a range and stops on a signal.
// It never keys the radio. Any sign of transmitting, or of someone else tuning, ends it.
import type { Socket } from "socket.io";
import type { ServerContext } from "./context.ts";
import { sendToRig, readSMeter } from "./rigComm.ts";
import { G90_MODEL } from "./rigctld.ts";

export type ScanEnd = "signal" | "stopped" | "tx" | "dial" | "error";
export interface ScanRequest { from: number; to: number; step: number; direction: 1 | -1; threshold: number }
export interface ScanJob extends ScanRequest { owner: string; hz: number }

/** Time for the radio's AGC and S meter to follow a new frequency. */
export const SCAN_SETTLE_MS = 250;
/** How far past a signal it is left behind, so a second scan does not stop on the same one. */
const SKIP_HZ = 3000;
/** How far past the first strong reading it looks for a stronger one. */
const CLIMB_HZ = 2000;
/** Difference between the dial and the last step that means someone else moved it. */
const MOVED_HZ = 10;
const S_FLOOR = -54;
/**
 * rigctld answers a read from its cache for about a second after a write, which is longer than a
 * step, so a turn of the dial would not be seen. The cache is off while scanning.
 */
const cacheBefore = new WeakMap<ServerContext, number>();

/** Client events that key the radio, retune it or take it away. */
const STOPPING_EVENTS = new Set([
  "set-ptt", "set-frequency", "tune-to-spot", "set-mode", "set-vfo", "set-split-vfo", "vfo-op",
  "set-power", "connect-rig", "disconnect-rig", "start-rigctld", "stop-rigctld", "send-raw",
  "cw-paddle", "cw-send-text", "voice-keyer:play",
]);

export function parseScanRequest(raw: unknown): ScanRequest | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const { from, to, step, threshold } = r as Record<string, number>;
  if (![from, to, step, threshold].every(Number.isFinite)) return null;
  if (from <= 0 || to - from < step || step < 10 || step > 25_000) return null;
  return { from, to, step, threshold, direction: r.direction === -1 ? -1 : 1 };
}

const emitState = (ctx: ServerContext, ended?: ScanEnd) =>
  ctx.io.emit("scan:state", { direction: ctx.scan?.direction ?? null, ended: ended ?? null });

export function stopScan(ctx: ServerContext, reason: ScanEnd = "stopped"): void {
  const job = ctx.scan;
  if (!job) return;
  ctx.scan = null;
  // A step still waiting its turn must not run behind the key-down or retune that ended the scan.
  const queued = ctx.rigCommandQueue.filter((q) => q.scan);
  if (queued.length) ctx.rigCommandQueue = ctx.rigCommandQueue.filter((q) => !q.scan);
  for (const q of queued) q.reject("Scan stopped");
  emitState(ctx, reason);
}

const appTransmitting = (ctx: ServerContext) =>
  !!(ctx.lastStatus?.ptt || ctx.pttOwnerSocketId || ctx.voiceJob || ctx.cwIsKeying);

const rigReady = (ctx: ServerContext) =>
  ctx.isConnected && ctx.powerState !== "off" && ctx.lastStatus?.radioResponding !== false;

export async function runScan(ctx: ServerContext, job: ScanJob, settleMs = SCAN_SETTLE_MS): Promise<void> {
  const alive = () => ctx.scan === job;
  const read = (cmd: string) => sendToRig(ctx, cmd, true);
  const readHz = async () => {
    const hz = Number(await read("f"));
    if (!Number.isFinite(hz) || hz <= 0) throw new Error("No frequency from the radio");
    return hz;
  };
  const isG90 = ctx.rigctldSettings.rigNumber === G90_MODEL;
  const level = async () => parseFloat(await readSMeter(read, S_FLOOR, isG90));
  // Two readings, so that a static crash does not end the scan.
  const signal = async () => {
    const first = await level();
    return first >= job.threshold ? Math.min(first, await level()) : first;
  };

  /** Ends the scan and returns false if it is no longer safe or wanted to move the dial. */
  const mayTune = async () => {
    if (!alive()) return false;
    if (!rigReady(ctx)) return stopScan(ctx, "error"), false;
    const ptt = (await read("t")) === "1";
    const hz = await readHz();
    if (!alive()) return false;
    if (ptt || appTransmitting(ctx)) return stopScan(ctx, "tx"), false;
    if (Math.abs(hz - job.hz) >= MOVED_HZ) return stopScan(ctx, "dial"), false;
    return true;
  };

  const tune = async (hz: number) => {
    const sent = sendToRig(ctx, `F ${hz}`, true);
    const entry = ctx.rigCommandQueue.find((q) => q.cmd === `F ${hz}`);
    if (entry) entry.scan = true;
    await sent;
    job.hz = await readHz();
    if (!alive()) return;
    ctx.lastStatus = { ...ctx.lastStatus, frequency: String(job.hz) };
    ctx.io.emit("rig-status", ctx.lastStatus);
    await new Promise((resolve) => setTimeout(resolve, settleMs));
  };

  /** The next step, turning round at either end of the range. */
  const next = () => {
    if (job.hz < job.from) return job.from;
    if (job.hz > job.to) return job.to;
    const edge = job.direction > 0 ? job.to : job.from;
    if (Math.abs(edge - job.hz) <= MOVED_HZ) {
      job.direction = job.direction > 0 ? -1 : 1;
      emitState(ctx);
    }
    return Math.min(job.to, Math.max(job.from, job.hz + job.direction * job.step));
  };

  try {
    // 0 means an earlier scan turned it off and has not put it back yet.
    const cacheMs = Number(await read("get_cache").catch(() => ""));
    if (cacheMs > 0) cacheBefore.set(ctx, cacheMs);
    await read("set_cache 0").catch((err) => console.warn("[RIG] Could not turn the rigctld cache off:", err));
    if (!alive()) return;
    job.hz = await readHz();
    let skip = (await signal()) >= job.threshold ? Math.ceil(SKIP_HZ / job.step) : 0;

    while (await mayTune()) {
      await tune(next());
      if (!alive()) return;
      let db = await signal();
      if (skip > 0) {
        skip = db >= job.threshold ? skip - 1 : 0;
        continue;
      }
      if (db < job.threshold) continue;

      // Found something. Look a little further and settle on the strongest reading.
      let best = { hz: job.hz, db };
      for (let i = Math.min(6, Math.ceil(CLIMB_HZ / job.step)); i > 0; i--) {
        const hz = job.hz + job.direction * job.step;
        if (hz < job.from || hz > job.to || !(await mayTune())) break;
        await tune(hz);
        if (!alive()) return;
        db = await level();
        if (db < job.threshold) break;
        if (db >= best.db) best = { hz: job.hz, db };
      }
      if (best.hz !== job.hz && (await mayTune())) await tune(best.hz);
      if (alive()) stopScan(ctx, "signal");
      return;
    }
  } catch (err) {
    if (alive()) {
      console.warn("[RIG] Scan failed:", err);
      stopScan(ctx, "error");
    }
  } finally {
    const restore = cacheBefore.get(ctx);
    if (restore && !ctx.scan) await read(`set_cache ${restore}`).catch(() => {});
  }
}

export function registerScanHandlers(socket: Socket, ctx: ServerContext): void {
  // Runs before the event's own handler, so the scan is over before the radio is keyed or retuned.
  socket.onAny((event: string) => {
    if (STOPPING_EVENTS.has(event)) stopScan(ctx, event === "set-ptt" || event.startsWith("cw-") || event === "voice-keyer:play" ? "tx" : "stopped");
  });

  socket.on("scan:start", (raw: unknown) => {
    const request = parseScanRequest(raw);
    if (!request) return;
    stopScan(ctx);
    if (!rigReady(ctx)) return void socket.emit("rig-op-error", "Not connected to the radio.");
    if (appTransmitting(ctx)) return void socket.emit("rig-op-error", "Cannot scan while transmitting.");
    ctx.scan = { ...request, owner: socket.id, hz: 0 };
    emitState(ctx);
    void runScan(ctx, ctx.scan);
  });

  socket.on("scan:stop", () => stopScan(ctx));
  socket.on("scan:get", () => socket.emit("scan:state", { direction: ctx.scan?.direction ?? null, ended: null }));
  socket.on("disconnect", () => { if (ctx.scan?.owner === socket.id) stopScan(ctx); });
}
