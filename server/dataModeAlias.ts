// G90 only: the laptop's audio reaches the radio through the rear port, which only U-D/L-D
// (Hamlib PKTUSB/PKTLSB) use. So choosing USB/LSB in the app keeps the radio in U-D/L-D and the app
// goes on calling it USB/LSB; choosing PKTUSB/PKTLSB is still the digital mode. The two share one
// radio mode, so each keeps its own filter width, which is sent along with the mode.

import fs from "fs";
import path from "path";
import type { ServerContext } from "./context.ts";

export type DataModeAlias = { voice: boolean; voiceWidth: string; dataWidth: string };

const TO_DATA: Record<string, string> = { USB: "PKTUSB", LSB: "PKTLSB" };
const TO_VOICE: Record<string, string> = { PKTUSB: "USB", PKTLSB: "LSB" };
const DEFAULTS: DataModeAlias = { voice: false, voiceWidth: "2700", dataWidth: "3000" };

export const usesRearAudio = (ctx: ServerContext) => ctx.rigctldSettings.rigNumber === "3088";

const file = (ctx: ServerContext) => (ctx.dataDir ? path.join(ctx.dataDir, "g90-modes.json") : null);

function state(ctx: ServerContext): DataModeAlias {
  if (!ctx.dataModeAlias) {
    let saved: Partial<DataModeAlias> = {};
    const source = file(ctx);
    try { if (source) saved = JSON.parse(fs.readFileSync(source, "utf-8")); } catch { /* none saved yet */ }
    ctx.dataModeAlias = { ...DEFAULTS, ...saved };
  }
  return ctx.dataModeAlias;
}

/** The mode and width to send to the radio for what was chosen in the app. */
export function toRigMode(ctx: ServerContext, mode: string, bandwidth: string | number = "-1"): { mode: string; bandwidth: string } {
  const width = String(bandwidth);
  const voice = mode in TO_DATA;
  if (!usesRearAudio(ctx) || !(voice || mode in TO_VOICE)) return { mode, bandwidth: width };

  const current = state(ctx);
  const key = voice ? "voiceWidth" : "dataWidth";
  const next = { ...current, voice, [key]: Number(width) > 0 ? width : current[key] };
  ctx.dataModeAlias = next;
  const target = file(ctx);
  try { if (target) fs.writeFileSync(target, JSON.stringify(next)); } catch (err) { console.error("[RIG] Failed to save G90 mode settings:", err); }
  return { mode: TO_DATA[mode] ?? mode, bandwidth: next[key] };
}

/** The name the app shows for the mode the radio reports. Remembers what the radio really is. */
export function toAppMode(ctx: ServerContext, rigMode: string): string {
  ctx.rigMode = rigMode;
  return usesRearAudio(ctx) && state(ctx).voice ? TO_VOICE[rigMode] ?? rigMode : rigMode;
}
