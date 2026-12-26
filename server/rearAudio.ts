// The G90 takes SSB audio from its mic jack in USB/LSB; only U-D/L-D (Hamlib PKTUSB/PKTLSB) use the
// rear port a DigiRig plugs into. Computer audio (voice keyer clips and the browser mic) switches to
// the data mode of the same sideband for the over and back afterwards.

import type { ServerContext } from "./context.ts";
import { toAppMode, usesRearAudio } from "./dataModeAlias.ts";

const REAR_AUDIO_MODE: Record<string, string> = { USB: "PKTUSB", LSB: "PKTLSB" };

export type ModeSwitch = { from: string; to: string };

/** The switch needed to send computer audio in the current mode, or null. */
export function rearAudioSwitch(ctx: ServerContext): ModeSwitch | null {
  const from = ctx.rigMode || ctx.lastStatus.mode;
  const to = usesRearAudio(ctx) ? REAR_AUDIO_MODE[from] : undefined;
  return to ? { from, to } : null;
}

async function readRigMode(ctx: ServerContext): Promise<string> {
  const [mode, bandwidth] = (await ctx.sendToRig("m", true, true)).split("\n");
  ctx.lastStatus = { ...ctx.lastStatus, mode: toAppMode(ctx, mode), bandwidth };
  ctx.io.emit("rig-status", ctx.lastStatus);
  return mode;
}

/** Sends a mode change (filter unchanged) and returns the mode the radio then reports. */
export async function setRigMode(ctx: ServerContext, mode: string): Promise<string> {
  await ctx.sendToRig(`M ${mode} -1`, true, true);
  return readRigMode(ctx);
}

/**
 * Unkeys and puts the radio back in the mode it was in before. Anyone about to key waits on
 * ctx.voiceRestore, so the hand mic is live again by then.
 */
export function restoreMode(ctx: ServerContext, { from, to }: ModeSwitch): Promise<void> {
  const restore = (async () => {
    try {
      await ctx.sendToRig("T 0", true, true);
      // Read live: leave it alone if someone has chosen another mode in the meantime.
      if (await readRigMode(ctx) === to) await setRigMode(ctx, from);
    } catch (err) {
      console.error(`[VOICE] Failed to restore ${from} mode:`, err);
    }
  })().finally(() => { if (ctx.voiceRestore === restore) ctx.voiceRestore = null; });
  ctx.voiceRestore = restore;
  return restore;
}

/** Undoes the browser mic's switch, if one is in effect. */
export function restoreMicMode(ctx: ServerContext): Promise<void> {
  const change = ctx.micModeSwitch;
  if (!change) return Promise.resolve();
  ctx.micModeSwitch = null;
  return restoreMode(ctx, change);
}
