// Picks the DigiRig sound card and starts backend audio when the server launches, so there is
// nothing to select or press. Opening audio never keys the radio: PTT is only ever set over CAT.
import type { ServerContext } from "./context.ts";
import { listAudioDevices, startAudio } from "./audio.ts";
import { pickDigirigDevice } from "./autodetect.ts";
import { G90_MODEL, addLog } from "./rigctld.ts";

export interface ListedDevice {
  name: string;
  hostAPIName: string;
  /** PortAudio's ordinal id, the oldest saved format. */
  altName: string;
}

/** Whether a saved device setting (JSON {name, hostAPIName}, bare name or ordinal) still exists. */
export function isDevicePresent(devices: ListedDevice[], saved: string): boolean {
  if (!saved) return false;
  try {
    const parsed = JSON.parse(saved);
    if (parsed && typeof parsed.name === "string") return devices.some((d) => d.name === parsed.name);
  } catch {
    // Not JSON: a bare name or an ordinal id.
  }
  return devices.some((d) => d.name === saved || d.altName === saved);
}

/**
 * The audio settings to start with. A saved device that still exists is kept; a missing or unset
 * one is replaced by the DigiRig. A generically named USB sound card only counts for a G90.
 */
export function planAudioStart(
  settings: ServerContext["audioSettings"],
  inputs: ListedDevice[],
  outputs: ListedDevice[],
  isG90: boolean,
): { settings: ServerContext["audioSettings"]; changed: boolean; start: boolean } {
  const next = { ...settings };
  let changed = false;
  const pick = (devices: ListedDevice[]) =>
    pickDigirigDevice(isG90 ? devices : devices.filter((d) => /digirig/i.test(d.name)));

  if (!isDevicePresent(inputs, next.inputDevice)) {
    const found = pick(inputs);
    if (found) { next.inputDevice = found; next.inboundEnabled = true; changed = true; }
  }
  if (!isDevicePresent(outputs, next.outputDevice)) {
    const found = pick(outputs);
    if (found) { next.outputDevice = found; next.outboundEnabled = true; changed = true; }
  }
  const start = isDevicePresent(inputs, next.inputDevice) || isDevicePresent(outputs, next.outputDevice);
  return { settings: next, changed, start };
}

export async function autoStartAudio(ctx: ServerContext): Promise<void> {
  if (!ctx.isAudioEngineReady || ctx.audioStatus !== "stopped") return;
  const { inputs, outputs, error } = await listAudioDevices(ctx);
  if (error) return;
  const plan = planAudioStart(ctx.audioSettings, inputs, outputs, ctx.rigctldSettings.rigNumber === G90_MODEL);
  if (plan.changed) {
    ctx.audioSettings = plan.settings;
    ctx.saveSettings();
    ctx.io.emit("settings-data", { audioSettings: ctx.audioSettings });
    addLog(ctx, "Selected the DigiRig sound card");
  }
  if (plan.start) await startAudio(ctx);
}
